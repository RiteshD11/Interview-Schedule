from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session, sessionmaker

logger = logging.getLogger(__name__)

SUPPORTED_EVENT_TYPES = frozenset({"BOOKING_CANCELLED", "SLOT_AVAILABLE"})
DEFAULT_LEASE_SECONDS = 60
DEFAULT_MAX_ATTEMPTS = 5


def utc_now_naive() -> datetime:
    """MySQL DATETIME(3) stores naive UTC timestamps matching Prisma's convention."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _new_claim_id() -> str:
    return f"claim:{uuid.uuid4()}"


def _extract_slot_id(event_row: dict[str, Any]) -> str | None:
    payload = event_row.get("payload")
    if isinstance(payload, str):
        try:
            payload = json.loads(payload)
        except json.JSONDecodeError:
            return None

    if isinstance(payload, dict):
        slot_id = payload.get("slotId")
        if isinstance(slot_id, str) and slot_id.strip():
            return slot_id.strip()

    if event_row.get("eventType") == "SLOT_AVAILABLE":
        aggregate_id = event_row.get("aggregateId")
        if isinstance(aggregate_id, str) and aggregate_id.strip():
            return aggregate_id.strip()

    return None


def enroll_candidate_waitlist(
    session_factory: sessionmaker[Session],
    candidate_id: str,
    slot_id: str,
) -> dict[str, Any]:
    """
    Enroll a candidate on a slot's waitlist using the global lock order:
    1. users row (candidate) FOR UPDATE
    2. interview_slots row (slot) FOR UPDATE
    """
    session = session_factory()
    try:
        user_row = session.execute(
            text("SELECT id, role FROM users WHERE id = :cid FOR UPDATE"),
            {"cid": candidate_id},
        ).mappings().first()

        if user_row is None:
            raise LookupError("Candidate not found")

        if user_row["role"] != "CANDIDATE":
            raise PermissionError("Only candidates can join the waitlist")

        active_booking = session.execute(
            text(
                "SELECT id FROM bookings "
                "WHERE candidateId = :cid AND status = 'CONFIRMED' LIMIT 1"
            ),
            {"cid": candidate_id},
        ).first()

        if active_booking is not None:
            raise ValueError("Candidate already has an active confirmed booking")

        slot_row = session.execute(
            text("SELECT id, status FROM interview_slots WHERE id = :sid FOR UPDATE"),
            {"sid": slot_id},
        ).mappings().first()

        if slot_row is None:
            raise LookupError("Interview slot not found")

        if slot_row["status"] == "CANCELLED":
            raise ValueError("Cannot join waitlist for a cancelled slot")

        if slot_row["status"] != "BOOKED":
            raise ValueError("Slot is currently available")

        duplicate = session.execute(
            text(
                "SELECT id FROM waitlist_entries "
                "WHERE candidateId = :cid AND slotId = :sid AND status = 'WAITING' LIMIT 1"
            ),
            {"cid": candidate_id, "sid": slot_id},
        ).first()

        if duplicate is not None:
            raise ValueError("Candidate is already on the waitlist for this slot")

        now = utc_now_naive()
        entry_id = str(uuid.uuid4())
        session.execute(
            text(
                "INSERT INTO waitlist_entries (id, candidateId, slotId, status, createdAt, updatedAt) "
                "VALUES (:id, :cid, :sid, 'WAITING', :now, :now)"
            ),
            {"id": entry_id, "cid": candidate_id, "sid": slot_id, "now": now},
        )
        session.commit()
        return {
            "id": entry_id,
            "candidateId": candidate_id,
            "slotId": slot_id,
            "status": "WAITING",
        }
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def reap_exhausted_events(
    session_factory: sessionmaker[Session],
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
) -> int:
    """
    Transition expired PROCESSING events that have exhausted max_attempts to FAILED
    and clear their lease metadata.
    """
    now = utc_now_naive()
    session = session_factory()
    try:
        res = session.execute(
            text(
                "UPDATE outbox_events "
                "SET status = 'FAILED', claimedAt = NULL, leaseExpiresAt = NULL, workerId = NULL "
                "WHERE status = 'PROCESSING' "
                "  AND leaseExpiresAt IS NOT NULL "
                "  AND leaseExpiresAt < :now "
                "  AND attempts >= :max_attempts"
            ),
            {"now": now, "max_attempts": max_attempts},
        )
        session.commit()
        return int(res.rowcount or 0)
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def claim_next_pending_event(
    session_factory: sessionmaker[Session],
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> dict[str, Any] | None:
    """
    Safely claim the oldest eligible outbox event using FOR UPDATE SKIP LOCKED:
    - PENDING events with attempts < max_attempts
    - Expired PROCESSING events (leaseExpiresAt < now) with attempts < max_attempts

    Assigns a unique claim identifier in workerId and sets claimedAt + leaseExpiresAt.
    """
    now = utc_now_naive()
    lease_expires_at = now + timedelta(seconds=lease_seconds)
    claim_id = _new_claim_id()

    session = session_factory()
    try:
        row = session.execute(
            text(
                "SELECT id, eventType, aggregateId, payload, status, attempts "
                "FROM outbox_events "
                "WHERE attempts < :max_attempts "
                "  AND ( "
                "    status = 'PENDING' "
                "    OR (status = 'PROCESSING' AND leaseExpiresAt IS NOT NULL AND leaseExpiresAt < :now) "
                "  ) "
                "ORDER BY createdAt ASC, id ASC "
                "LIMIT 1 "
                "FOR UPDATE SKIP LOCKED"
            ),
            {"max_attempts": max_attempts, "now": now},
        ).mappings().first()

        if row is None:
            session.rollback()
            return None

        session.execute(
            text(
                "UPDATE outbox_events "
                "SET status = 'PROCESSING', "
                "    attempts = attempts + 1, "
                "    claimedAt = :now, "
                "    leaseExpiresAt = :lease_expires_at, "
                "    workerId = :worker_id "
                "WHERE id = :id"
            ),
            {
                "id": row["id"],
                "now": now,
                "lease_expires_at": lease_expires_at,
                "worker_id": claim_id,
            },
        )
        session.commit()

        claimed = dict(row)
        claimed["attempts"] = int(row["attempts"]) + 1
        claimed["status"] = "PROCESSING"
        claimed["claimedAt"] = now
        claimed["leaseExpiresAt"] = lease_expires_at
        claimed["workerId"] = claim_id
        return claimed
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def renew_event_lease(
    session_factory: sessionmaker[Session],
    event_id: str,
    claim_id: str,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> bool:
    """
    Conditionally extend leaseExpiresAt only if this claim still owns the event.
    Returns True if renewed, False if the claim has already been replaced/released.
    """
    new_expiry = utc_now_naive() + timedelta(seconds=lease_seconds)
    session = session_factory()
    try:
        res = session.execute(
            text(
                "UPDATE outbox_events "
                "SET leaseExpiresAt = :new_expiry "
                "WHERE id = :id AND status = 'PROCESSING' AND workerId = :worker_id"
            ),
            {"id": event_id, "worker_id": claim_id, "new_expiry": new_expiry},
        )
        session.commit()
        return (res.rowcount or 0) == 1
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _mark_event_failed_or_retry(
    session_factory: sessionmaker[Session],
    event_id: str,
    claim_id: str | None,
    attempts: int,
    max_attempts: int,
) -> str:
    """
    Conditionally transition an event to FAILED (if exhausted) or PENDING (for retry),
    clearing claimedAt, leaseExpiresAt, and workerId. Never overwrites a newer claim.
    """
    new_status = "FAILED" if attempts >= max_attempts else "PENDING"
    session = session_factory()
    try:
        if claim_id is not None:
            res = session.execute(
                text(
                    "UPDATE outbox_events "
                    "SET status = :status, claimedAt = NULL, leaseExpiresAt = NULL, workerId = NULL "
                    "WHERE id = :id AND status = 'PROCESSING' AND workerId = :worker_id"
                ),
                {"status": new_status, "id": event_id, "worker_id": claim_id},
            )
            session.commit()
            if (res.rowcount or 0) == 0:
                return "claim_lost"
        else:
            session.execute(
                text(
                    "UPDATE outbox_events "
                    "SET status = :status, claimedAt = NULL, leaseExpiresAt = NULL, workerId = NULL "
                    "WHERE id = :id"
                ),
                {"status": new_status, "id": event_id},
            )
            session.commit()
        return new_status
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def _mark_event_processed_idempotent(
    session: Session,
    event_id: str,
    claim_id: str | None,
    now: datetime,
) -> None:
    session.execute(
        text(
            "INSERT IGNORE INTO processed_events (id, eventId, processedAt) "
            "VALUES (:id, :event_id, :now)"
        ),
        {"id": str(uuid.uuid4()), "event_id": event_id, "now": now},
    )
    if claim_id is not None:
        res = session.execute(
            text(
                "UPDATE outbox_events "
                "SET status = 'PROCESSED', "
                "    processedAt = COALESCE(processedAt, :now), "
                "    claimedAt = NULL, "
                "    leaseExpiresAt = NULL, "
                "    workerId = NULL "
                "WHERE id = :id AND status = 'PROCESSING' AND workerId = :worker_id"
            ),
            {"id": event_id, "now": now, "worker_id": claim_id},
        )
        if (res.rowcount or 0) != 1:
            raise RuntimeError("Outbox claim lost before completion")
    else:
        session.execute(
            text(
                "UPDATE outbox_events "
                "SET status = 'PROCESSED', "
                "    processedAt = COALESCE(processedAt, :now), "
                "    claimedAt = NULL, "
                "    leaseExpiresAt = NULL, "
                "    workerId = NULL "
                "WHERE id = :id"
            ),
            {"id": event_id, "now": now},
        )


def process_claimed_event(
    session_factory: sessionmaker[Session],
    event: dict[str, Any],
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> dict[str, Any]:
    """
    Process a previously claimed OutboxEvent atomically and idempotently.

    Global lock ordering inside the assignment transaction:
    1. outbox_events row (event_id) FOR UPDATE — verifies claim ownership (workerId fencing)
       and extends leaseExpiresAt so no other worker can reclaim while this transaction runs.
    2. users row (candidateId) FOR UPDATE
    3. waitlist_entries row (entryId) FOR UPDATE
    4. interview_slots row (slotId) FOR UPDATE
    """
    event_id = str(event["id"])
    event_type = str(event.get("eventType", ""))
    attempts = int(event.get("attempts", 1))
    claim_id = event.get("workerId")
    if claim_id is not None:
        claim_id = str(claim_id)

    if event_type not in SUPPORTED_EVENT_TYPES:
        logger.warning("Unsupported outbox eventType=%s id=%s", event_type, event_id)
        final_status = _mark_event_failed_or_retry(
            session_factory, event_id, claim_id, max_attempts, max_attempts
        )
        return {"status": final_status, "reason": "unsupported_event_type", "eventId": event_id}

    slot_id = _extract_slot_id(event)
    if not slot_id:
        logger.warning("Malformed payload missing slotId for event id=%s", event_id)
        final_status = _mark_event_failed_or_retry(
            session_factory, event_id, claim_id, max_attempts, max_attempts
        )
        return {"status": final_status, "reason": "malformed_payload", "eventId": event_id}

    session = session_factory()
    try:
        now = utc_now_naive()

        # 1. Lock the outbox_events row FIRST and verify claim ownership (fencing check).
        locked_event = session.execute(
            text(
                "SELECT id, status, workerId, leaseExpiresAt, attempts "
                "FROM outbox_events "
                "WHERE id = :id "
                "FOR UPDATE"
            ),
            {"id": event_id},
        ).mappings().first()

        if locked_event is None:
            session.rollback()
            return {"status": "event_missing", "eventId": event_id}

        # Idempotency check using processed_events.eventId (UNIQUE)
        already_processed = session.execute(
            text("SELECT id FROM processed_events WHERE eventId = :event_id LIMIT 1"),
            {"event_id": event_id},
        ).first()

        if already_processed is not None:
            # If this worker still owns the claim (or event wasn't fenced with a claim_id), clear lease cleanly.
            if claim_id is None or (
                locked_event["status"] == "PROCESSING" and locked_event["workerId"] == claim_id
            ):
                session.execute(
                    text(
                        "UPDATE outbox_events "
                        "SET status = 'PROCESSED', "
                        "    processedAt = COALESCE(processedAt, :now), "
                        "    claimedAt = NULL, "
                        "    leaseExpiresAt = NULL, "
                        "    workerId = NULL "
                        "WHERE id = :id"
                    ),
                    {"id": event_id, "now": now},
                )
                session.commit()
            else:
                session.rollback()
            return {"status": "duplicate_skipped", "eventId": event_id}

        # Fencing: a worker whose claim has been replaced must stop without assigning anything.
        if claim_id is not None:
            if locked_event["status"] != "PROCESSING" or locked_event["workerId"] != claim_id:
                session.rollback()
                logger.info(
                    "Claim lost for outbox event id=%s; aborting without assignment", event_id
                )
                return {"status": "claim_lost", "eventId": event_id}

            # Renew lease while holding the FOR UPDATE lock on outbox_events so no other
            # worker can reclaim this event during the assignment transaction.
            extended_expiry = now + timedelta(seconds=lease_seconds)
            session.execute(
                text(
                    "UPDATE outbox_events "
                    "SET leaseExpiresAt = :extended_expiry "
                    "WHERE id = :id AND status = 'PROCESSING' AND workerId = :worker_id"
                ),
                {
                    "id": event_id,
                    "worker_id": claim_id,
                    "extended_expiry": extended_expiry,
                },
            )

        # Non-locking FIFO scan of waiting entries for this slot
        waiting_entries = session.execute(
            text(
                "SELECT id, candidateId "
                "FROM waitlist_entries "
                "WHERE slotId = :slot_id AND status = 'WAITING' "
                "ORDER BY createdAt ASC, id ASC"
            ),
            {"slot_id": slot_id},
        ).mappings().all()

        for entry in waiting_entries:
            entry_id = str(entry["id"])
            candidate_id = str(entry["candidateId"])

            # 2. Lock candidate row in users (global lock order)
            user_row = session.execute(
                text("SELECT id, role FROM users WHERE id = :cid FOR UPDATE"),
                {"cid": candidate_id},
            ).mappings().first()

            # 3. Re-verify waitlist entry is still WAITING under lock
            locked_entry = session.execute(
                text("SELECT id, status FROM waitlist_entries WHERE id = :eid FOR UPDATE"),
                {"eid": entry_id},
            ).mappings().first()

            if locked_entry is None or locked_entry["status"] != "WAITING":
                continue

            if user_row is None or user_row["role"] != "CANDIDATE":
                session.execute(
                    text(
                        "UPDATE waitlist_entries SET status = 'CANCELLED', updatedAt = :now "
                        "WHERE id = :eid"
                    ),
                    {"eid": entry_id, "now": now},
                )
                continue

            # Skip candidates who already hold an active CONFIRMED booking
            active_booking = session.execute(
                text(
                    "SELECT id FROM bookings "
                    "WHERE candidateId = :cid AND status = 'CONFIRMED' LIMIT 1"
                ),
                {"cid": candidate_id},
            ).first()

            if active_booking is not None:
                session.execute(
                    text(
                        "UPDATE waitlist_entries SET status = 'CANCELLED', updatedAt = :now "
                        "WHERE id = :eid"
                    ),
                    {"eid": entry_id, "now": now},
                )
                continue

            # 4. Lock target interview_slots row (global lock order)
            slot_row = session.execute(
                text("SELECT id, status FROM interview_slots WHERE id = :sid FOR UPDATE"),
                {"sid": slot_id},
            ).mappings().first()

            if slot_row is None or slot_row["status"] != "AVAILABLE":
                _mark_event_processed_idempotent(session, event_id, claim_id, now)
                session.commit()
                return {
                    "status": "slot_unavailable",
                    "eventId": event_id,
                    "slotId": slot_id,
                }

            slot_active_booking = session.execute(
                text(
                    "SELECT id FROM bookings "
                    "WHERE slotId = :sid AND status = 'CONFIRMED' LIMIT 1"
                ),
                {"sid": slot_id},
            ).first()

            if slot_active_booking is not None:
                _mark_event_processed_idempotent(session, event_id, claim_id, now)
                session.commit()
                return {
                    "status": "slot_already_booked",
                    "eventId": event_id,
                    "slotId": slot_id,
                }

            # Atomically create booking, mark slot BOOKED, mark waitlist ASSIGNED,
            # record processed event, and mark outbox event PROCESSED (clearing lease).
            booking_id = str(uuid.uuid4())
            session.execute(
                text(
                    "INSERT INTO bookings (id, candidateId, slotId, status, createdAt, updatedAt) "
                    "VALUES (:id, :cid, :sid, 'CONFIRMED', :now, :now)"
                ),
                {"id": booking_id, "cid": candidate_id, "sid": slot_id, "now": now},
            )
            session.execute(
                text(
                    "UPDATE interview_slots SET status = 'BOOKED', updatedAt = :now "
                    "WHERE id = :sid"
                ),
                {"sid": slot_id, "now": now},
            )
            session.execute(
                text(
                    "UPDATE waitlist_entries SET status = 'ASSIGNED', updatedAt = :now "
                    "WHERE id = :eid"
                ),
                {"eid": entry_id, "now": now},
            )
            _mark_event_processed_idempotent(session, event_id, claim_id, now)
            session.commit()

            logger.info(
                "Waitlist assigned slot=%s candidate=%s booking=%s event=%s",
                slot_id,
                candidate_id,
                booking_id,
                event_id,
            )
            return {
                "status": "assigned",
                "eventId": event_id,
                "slotId": slot_id,
                "candidateId": candidate_id,
                "bookingId": booking_id,
                "waitlistEntryId": entry_id,
            }

        # No eligible waiting candidates remained for this slot.
        _mark_event_processed_idempotent(session, event_id, claim_id, now)
        session.commit()
        return {"status": "no_eligible_candidates", "eventId": event_id, "slotId": slot_id}
    except Exception as exc:
        session.rollback()
        logger.error("Failed processing outbox event id=%s error=%s", event_id, type(exc).__name__)
        final_status = _mark_event_failed_or_retry(
            session_factory, event_id, claim_id, attempts, max_attempts
        )
        return {"status": final_status, "eventId": event_id, "error": type(exc).__name__}
    finally:
        session.close()


def process_next_event(
    session_factory: sessionmaker[Session],
    max_attempts: int = DEFAULT_MAX_ATTEMPTS,
    lease_seconds: int = DEFAULT_LEASE_SECONDS,
) -> dict[str, Any] | None:
    reap_exhausted_events(session_factory, max_attempts=max_attempts)
    claimed = claim_next_pending_event(
        session_factory,
        max_attempts=max_attempts,
        lease_seconds=lease_seconds,
    )
    if claimed is None:
        return None
    return process_claimed_event(
        session_factory,
        claimed,
        max_attempts=max_attempts,
        lease_seconds=lease_seconds,
    )
