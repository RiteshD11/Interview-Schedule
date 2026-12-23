from __future__ import annotations

import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.config import normalize_database_url
from app.database import check_database_connection, get_session_factory
from app.main import app
from app.waitlist_service import (
    claim_next_pending_event,
    enroll_candidate_waitlist,
    process_claimed_event,
    process_next_event,
)


def _utc_naive(offset_seconds: int = 0) -> datetime:
    return (datetime.now(timezone.utc) + timedelta(seconds=offset_seconds)).replace(tzinfo=None)


@pytest.fixture
def db_ctx():
    """Creates isolated MySQL fixture records and cleans them up safely after each test."""
    sf = get_session_factory()
    suffix = uuid.uuid4().hex[:10]
    created_users: list[str] = []
    created_interviewers: list[str] = []
    created_slots: list[str] = []
    created_events: list[str] = []

    def make_user(role: str = "CANDIDATE") -> str:
        uid = str(uuid.uuid4())
        now = _utc_naive()
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO users (id, name, email, passwordHash, role, tokenVersion, createdAt, updatedAt) "
                    "VALUES (:id, :name, :email, 'test-hash', :role, 0, :now, :now)"
                ),
                {"id": uid, "name": f"PyUser {suffix}", "email": f"py-{uid[:8]}-{suffix}@example.com", "role": role, "now": now},
            )
            s.commit()
        created_users.append(uid)
        return uid

    def make_interviewer() -> str:
        iid = str(uuid.uuid4())
        now = _utc_naive()
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO interviewers (id, name, email, createdAt, updatedAt) "
                    "VALUES (:id, :name, :email, :now, :now)"
                ),
                {"id": iid, "name": f"PyInt {suffix}", "email": f"py-int-{iid[:8]}-{suffix}@example.com", "now": now},
            )
            s.commit()
        created_interviewers.append(iid)
        return iid

    def make_slot(interviewer_id: str, status: str = "AVAILABLE", hours_ahead: int = 24) -> str:
        sid = str(uuid.uuid4())
        now = _utc_naive()
        start = _utc_naive(hours_ahead * 3600)
        end = start + timedelta(hours=1)
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO interview_slots (id, interviewerId, startTime, endTime, status, createdAt, updatedAt) "
                    "VALUES (:id, :iid, :start, :end, :status, :now, :now)"
                ),
                {"id": sid, "iid": interviewer_id, "start": start, "end": end, "status": status, "now": now},
            )
            s.commit()
        created_slots.append(sid)
        return sid

    def make_booking(candidate_id: str, slot_id: str, status: str = "CONFIRMED") -> str:
        bid = str(uuid.uuid4())
        now = _utc_naive()
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO bookings (id, candidateId, slotId, status, createdAt, updatedAt) "
                    "VALUES (:id, :cid, :sid, :status, :now, :now)"
                ),
                {"id": bid, "cid": candidate_id, "sid": slot_id, "status": status, "now": now},
            )
            s.commit()
        return bid

    def make_waitlist_entry(candidate_id: str, slot_id: str, status: str = "WAITING", created_offset: int = 0) -> str:
        eid = str(uuid.uuid4())
        ts = _utc_naive(created_offset)
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO waitlist_entries (id, candidateId, slotId, status, createdAt, updatedAt) "
                    "VALUES (:id, :cid, :sid, :status, :ts, :ts)"
                ),
                {"id": eid, "cid": candidate_id, "sid": slot_id, "status": status, "ts": ts},
            )
            s.commit()
        return eid

    def make_outbox_event(event_type: str, aggregate_id: str, payload: dict, status: str = "PENDING") -> str:
        ev_id = str(uuid.uuid4())
        now = _utc_naive()
        with sf() as s:
            s.execute(
                text(
                    "INSERT INTO outbox_events (id, eventType, aggregateId, payload, status, attempts, createdAt) "
                    "VALUES (:id, :et, :agg, :payload, :status, 0, :now)"
                ),
                {"id": ev_id, "et": event_type, "agg": aggregate_id, "payload": json.dumps(payload), "status": status, "now": now},
            )
            s.commit()
        created_events.append(ev_id)
        return ev_id

    yield {
        "sf": sf,
        "make_user": make_user,
        "make_interviewer": make_interviewer,
        "make_slot": make_slot,
        "make_booking": make_booking,
        "make_waitlist_entry": make_waitlist_entry,
        "make_outbox_event": make_outbox_event,
    }

    with sf() as s:
        if created_events:
            s.execute(text("DELETE FROM processed_events WHERE eventId IN :ids"), {"ids": tuple(created_events)})
            s.execute(text("DELETE FROM outbox_events WHERE id IN :ids"), {"ids": tuple(created_events)})
        if created_slots:
            s.execute(text("DELETE FROM waitlist_entries WHERE slotId IN :ids"), {"ids": tuple(created_slots)})
            s.execute(text("DELETE FROM bookings WHERE slotId IN :ids"), {"ids": tuple(created_slots)})
            s.execute(text("DELETE FROM interview_slots WHERE id IN :ids"), {"ids": tuple(created_slots)})
        if created_users:
            s.execute(text("DELETE FROM bookings WHERE candidateId IN :ids"), {"ids": tuple(created_users)})
            s.execute(text("DELETE FROM users WHERE id IN :ids"), {"ids": tuple(created_users)})
        if created_interviewers:
            s.execute(text("DELETE FROM interviewers WHERE id IN :ids"), {"ids": tuple(created_interviewers)})
        s.commit()


def test_health_endpoints_and_db_config():
    client = TestClient(app)
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "success"

    assert check_database_connection() is True
    r_db = client.get("/health/db")
    assert r_db.status_code == 200
    assert r_db.json() == {"status": "success", "database": "connected"}

    normalized = normalize_database_url("mysql://u:p@localhost:3306/interviewflow?schema=public")
    assert normalized == "mysql+pymysql://u:p@localhost:3306/interviewflow"


def test_waitlist_enrollment_and_duplicate_rejection(db_ctx):
    sf = db_ctx["sf"]
    cand = db_ctx["make_user"]()
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="BOOKED")

    entry = enroll_candidate_waitlist(sf, cand, slot)
    assert entry["status"] == "WAITING"

    with pytest.raises(ValueError, match="already on the waitlist"):
        enroll_candidate_waitlist(sf, cand, slot)


def test_fifo_selection_skips_ineligible_and_already_booked_candidates(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    target_slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=48)
    other_slot = db_ctx["make_slot"](interviewer, status="BOOKED", hours_ahead=50)

    # Candidate 1: cancelled waitlist entry (ineligible)
    c1 = db_ctx["make_user"]()
    db_ctx["make_waitlist_entry"](c1, target_slot, status="CANCELLED", created_offset=-300)

    # Candidate 2: already has an active CONFIRMED booking on other_slot (must be skipped)
    c2 = db_ctx["make_user"]()
    db_ctx["make_booking"](c2, other_slot, status="CONFIRMED")
    c2_entry = db_ctx["make_waitlist_entry"](c2, target_slot, status="WAITING", created_offset=-200)

    # Candidate 3: oldest eligible candidate -> MUST win!
    c3 = db_ctx["make_user"]()
    c3_entry = db_ctx["make_waitlist_entry"](c3, target_slot, status="WAITING", created_offset=-100)

    # Candidate 4: newer eligible candidate -> must remain WAITING
    c4 = db_ctx["make_user"]()
    c4_entry = db_ctx["make_waitlist_entry"](c4, target_slot, status="WAITING", created_offset=-10)

    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", target_slot, {"slotId": target_slot})

    result = process_next_event(sf)
    assert result is not None
    assert result["status"] == "assigned"
    assert result["candidateId"] == c3

    with sf() as s:
        assert s.execute(text("SELECT status FROM interview_slots WHERE id = :id"), {"id": target_slot}).scalar() == "BOOKED"
        assert s.execute(text("SELECT status FROM waitlist_entries WHERE id = :id"), {"id": c2_entry}).scalar() == "CANCELLED"
        assert s.execute(text("SELECT status FROM waitlist_entries WHERE id = :id"), {"id": c3_entry}).scalar() == "ASSIGNED"
        assert s.execute(text("SELECT status FROM waitlist_entries WHERE id = :id"), {"id": c4_entry}).scalar() == "WAITING"
        assert s.execute(text("SELECT status FROM outbox_events WHERE id = :id"), {"id": ev_id}).scalar() == "PROCESSED"
        assert s.execute(text("SELECT COUNT(*) FROM processed_events WHERE eventId = :id"), {"id": ev_id}).scalar() == 1
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id AND status = 'CONFIRMED'"), {"id": target_slot}).scalar() == 1


def test_duplicate_event_delivery_is_idempotent(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=72)
    c1 = db_ctx["make_user"]()
    db_ctx["make_waitlist_entry"](c1, slot, status="WAITING", created_offset=-60)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    first = process_next_event(sf)
    assert first is not None and first["status"] == "assigned"

    # Re-deliver the exact same event ID
    redelivered = process_claimed_event(
        sf,
        {"id": ev_id, "eventType": "BOOKING_CANCELLED", "aggregateId": slot, "payload": {"slotId": slot}, "attempts": 2},
    )
    assert redelivered["status"] == "duplicate_skipped"

    with sf() as s:
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id AND status = 'CONFIRMED'"), {"id": slot}).scalar() == 1


def test_two_workers_cannot_claim_same_event_simultaneously(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=96)
    ev_id = db_ctx["make_outbox_event"]("SLOT_AVAILABLE", slot, {"slotId": slot})

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(claim_next_pending_event, sf)
        f2 = pool.submit(claim_next_pending_event, sf)
        claims = [f1.result(), f2.result()]

    claimed_matching = [c for c in claims if c is not None and c["id"] == ev_id]
    assert len(claimed_matching) == 1


def test_failed_or_malformed_event_is_never_marked_processed(db_ctx):
    sf = db_ctx["sf"]
    ev_bad = db_ctx["make_outbox_event"]("UNSUPPORTED_TYPE", "agg-1", {"foo": "bar"})
    result = process_next_event(sf)
    assert result is not None
    assert result["status"] == "FAILED"

    with sf() as s:
        row = s.execute(
            text("SELECT status, claimedAt, leaseExpiresAt, workerId FROM outbox_events WHERE id = :id"),
            {"id": ev_bad},
        ).mappings().first()
        assert row is not None
        assert row["status"] == "FAILED"
        assert row["claimedAt"] is None
        assert row["leaseExpiresAt"] is None
        assert row["workerId"] is None
        assert s.execute(text("SELECT COUNT(*) FROM processed_events WHERE eventId = :id"), {"id": ev_bad}).scalar() == 0


def test_crash_recovery_reclaims_expired_processing_event_and_processes_once(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=120)
    cand = db_ctx["make_user"]()
    db_ctx["make_waitlist_entry"](cand, slot, status="WAITING", created_offset=-60)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    # Worker 1 claims event and "crashes" before processing.
    claim1 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim1 is not None and claim1["id"] == ev_id
    assert claim1["workerId"] is not None

    # Simulate lease expiration after Worker 1 crash.
    with sf() as s:
        s.execute(
            text("UPDATE outbox_events SET leaseExpiresAt = :expired WHERE id = :id"),
            {"id": ev_id, "expired": _utc_naive(-10)},
        )
        s.commit()

    # Worker 2 recovers and processes the event exactly once.
    claim2 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim2 is not None and claim2["id"] == ev_id
    assert claim2["workerId"] != claim1["workerId"]
    assert claim2["attempts"] == 2

    res2 = process_claimed_event(sf, claim2, max_attempts=5, lease_seconds=60)
    assert res2["status"] == "assigned"
    assert res2["candidateId"] == cand

    # Lease fields must be cleared on completion.
    with sf() as s:
        row = s.execute(
            text("SELECT status, claimedAt, leaseExpiresAt, workerId FROM outbox_events WHERE id = :id"),
            {"id": ev_id},
        ).mappings().first()
        assert row is not None
        assert row["status"] == "PROCESSED"
        assert row["claimedAt"] is None
        assert row["leaseExpiresAt"] is None
        assert row["workerId"] is None
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id AND status = 'CONFIRMED'"), {"id": slot}).scalar() == 1


def test_active_unexpired_lease_is_not_reclaimed(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=144)
    ev_id = db_ctx["make_outbox_event"]("SLOT_AVAILABLE", slot, {"slotId": slot})

    claim1 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim1 is not None and claim1["id"] == ev_id

    # A second worker must NOT reclaim the event while its lease is still unexpired.
    claim2 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim2 is None


def test_stale_worker_cannot_assign_or_overwrite_newer_claim(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=168)
    cand = db_ctx["make_user"]()
    db_ctx["make_waitlist_entry"](cand, slot, status="WAITING", created_offset=-60)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    # Worker 1 claims event, then stalls until its lease expires.
    claim1 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim1 is not None and claim1["id"] == ev_id

    with sf() as s:
        s.execute(
            text("UPDATE outbox_events SET leaseExpiresAt = :expired WHERE id = :id"),
            {"id": ev_id, "expired": _utc_naive(-5)},
        )
        s.commit()

    # Worker 2 replaces Worker 1's claim.
    claim2 = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim2 is not None and claim2["id"] == ev_id
    assert claim2["workerId"] != claim1["workerId"]

    # Worker 1 wakes up late and tries to process using its stale claim -> MUST abort!
    stale_res = process_claimed_event(sf, claim1, max_attempts=5, lease_seconds=60)
    assert stale_res["status"] == "claim_lost"

    with sf() as s:
        row = s.execute(
            text("SELECT status, workerId FROM outbox_events WHERE id = :id"),
            {"id": ev_id},
        ).mappings().first()
        assert row is not None
        assert row["status"] == "PROCESSING"
        assert row["workerId"] == claim2["workerId"]
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id"), {"id": slot}).scalar() == 0

    # Worker 2 completes successfully.
    ok_res = process_claimed_event(sf, claim2, max_attempts=5, lease_seconds=60)
    assert ok_res["status"] == "assigned"

    with sf() as s:
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id AND status = 'CONFIRMED'"), {"id": slot}).scalar() == 1


def test_exhausted_expired_event_is_marked_failed(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=192)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    # Simulate an event that was claimed max_attempts times and whose lease expired.
    with sf() as s:
        s.execute(
            text(
                "UPDATE outbox_events "
                "SET status = 'PROCESSING', attempts = 3, claimedAt = :old, "
                "    leaseExpiresAt = :expired, workerId = 'claim:dead-worker' "
                "WHERE id = :id"
            ),
            {"id": ev_id, "old": _utc_naive(-120), "expired": _utc_naive(-10)},
        )
        s.commit()

    # process_next_event runs reaper -> transitions exhausted expired row to FAILED.
    res = process_next_event(sf, max_attempts=3, lease_seconds=60)
    assert res is None

    with sf() as s:
        row = s.execute(
            text("SELECT status, claimedAt, leaseExpiresAt, workerId FROM outbox_events WHERE id = :id"),
            {"id": ev_id},
        ).mappings().first()
        assert row is not None
        assert row["status"] == "FAILED"
        assert row["claimedAt"] is None
        assert row["leaseExpiresAt"] is None
        assert row["workerId"] is None


def test_no_eligible_candidate_marks_event_processed_and_leaves_slot_available(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=216)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    res = process_next_event(sf, max_attempts=5, lease_seconds=60)
    assert res is not None
    assert res["status"] == "no_eligible_candidates"

    with sf() as s:
        assert s.execute(text("SELECT status FROM outbox_events WHERE id = :id"), {"id": ev_id}).scalar() == "PROCESSED"
        assert s.execute(text("SELECT COUNT(*) FROM processed_events WHERE eventId = :id"), {"id": ev_id}).scalar() == 1
        assert s.execute(text("SELECT status FROM interview_slots WHERE id = :id"), {"id": slot}).scalar() == "AVAILABLE"
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id"), {"id": slot}).scalar() == 0


def test_concurrent_workers_processing_same_event_assign_exactly_once(db_ctx):
    sf = db_ctx["sf"]
    interviewer = db_ctx["make_interviewer"]()
    slot = db_ctx["make_slot"](interviewer, status="AVAILABLE", hours_ahead=240)
    c1 = db_ctx["make_user"]()
    c2 = db_ctx["make_user"]()
    e1 = db_ctx["make_waitlist_entry"](c1, slot, status="WAITING", created_offset=-120)
    e2 = db_ctx["make_waitlist_entry"](c2, slot, status="WAITING", created_offset=-60)
    ev_id = db_ctx["make_outbox_event"]("BOOKING_CANCELLED", slot, {"slotId": slot})

    claim = claim_next_pending_event(sf, max_attempts=5, lease_seconds=60)
    assert claim is not None and claim["id"] == ev_id

    # Two workers race to process the exact same claimed event concurrently against real MySQL.
    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(process_claimed_event, sf, dict(claim), 5, 60)
        f2 = pool.submit(process_claimed_event, sf, dict(claim), 5, 60)
        statuses = sorted([f1.result()["status"], f2.result()["status"]])

    assert statuses == ["assigned", "duplicate_skipped"]

    with sf() as s:
        assert s.execute(text("SELECT COUNT(*) FROM bookings WHERE slotId = :id AND status = 'CONFIRMED'"), {"id": slot}).scalar() == 1
        assert s.execute(text("SELECT status FROM interview_slots WHERE id = :id"), {"id": slot}).scalar() == "BOOKED"
        assert s.execute(text("SELECT status FROM waitlist_entries WHERE id = :id"), {"id": e1}).scalar() == "ASSIGNED"
        assert s.execute(text("SELECT status FROM waitlist_entries WHERE id = :id"), {"id": e2}).scalar() == "WAITING"
        assert s.execute(text("SELECT status FROM outbox_events WHERE id = :id"), {"id": ev_id}).scalar() == "PROCESSED"
        assert s.execute(text("SELECT COUNT(*) FROM processed_events WHERE eventId = :id"), {"id": ev_id}).scalar() == 1

