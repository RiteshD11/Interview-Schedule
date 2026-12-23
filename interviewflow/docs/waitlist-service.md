# InterviewFlow Waitlist Service

## Architecture & Responsibilities

InterviewFlow splits scheduling concerns cleanly across two services sharing the same MySQL database (`interviewflow`):

- **TypeScript Backend (`backend/`):**
  - Authentication, RBAC, interviewer & slot management, candidate bookings, **waitlist enrollment** (`POST /api/candidate/waitlist`), and **transactional outbox emission** (`BOOKING_CANCELLED` inserted atomically in `cancelCandidateBooking` when a `BOOKED` slot returns to `AVAILABLE`).
- **Python FastAPI Waitlist Service (`waitlist-service/`):**
  - Exposes health endpoints (`GET /health`, `GET /health/db`).
  - Runs an independent polling background worker (`python -m app.worker`) that consumes pending `outbox_events` and assigns freed slots to waitlisted candidates in FIFO order.

## Shared MySQL Schema

The Python service maps directly onto Prisma's existing MySQL tables (no schema changes required):
- `users`
- `interview_slots`
- `bookings`
- `waitlist_entries`
- `outbox_events`
- `processed_events`

## Event Processing Flow

1. **Safe Multi-Worker Claiming & Crash Recovery:**
   ```sql
   SELECT id, eventType, aggregateId, payload, status, attempts
   FROM outbox_events
   WHERE attempts < :max_attempts
     AND (
       status = 'PENDING'
       OR (status = 'PROCESSING' AND leaseExpiresAt IS NOT NULL AND leaseExpiresAt < :now)
     )
   ORDER BY createdAt ASC, id ASC
   LIMIT 1
   FOR UPDATE SKIP LOCKED
   ```
   The worker atomically flips the claimed row to `PROCESSING`, increments `attempts`, assigns a unique claim identifier in `workerId`, sets `claimedAt = :now` and `leaseExpiresAt = :now + lease_seconds` (default `60s`). Expired `PROCESSING` rows with `attempts >= max_attempts` are reaped to `FAILED` with lease metadata cleared.

2. **Fencing & Lease Protection:**
   - Inside the assignment transaction, the worker locks the `outbox_events` row **first** (`FOR UPDATE`), verifies `status == 'PROCESSING'` and `workerId == claim_id`, and extends `leaseExpiresAt`.
   - A stale worker whose claim has been replaced aborts immediately (`claim_lost`) without creating a booking or overwriting the newer claim.
   - All transitions to `PROCESSED`, `PENDING`, or `FAILED` are conditional on `workerId` and clear `claimedAt`, `leaseExpiresAt`, and `workerId`.

3. **Idempotency (`processed_events`):**
   - Before assignment, the worker checks `processed_events.eventId` (UNIQUE).
   - Duplicate deliveries are marked `PROCESSED` without creating a second booking.

4. **FIFO Candidate Selection:**
   - Queries `waitlist_entries` for the slot where `status = 'WAITING'`, ordered by `createdAt ASC, id ASC`.
   - Skips entries whose user is missing/non-candidate or already holds an active `CONFIRMED` booking (cancelling those stale waitlist entries).

5. **Atomic Assignment & Global Lock Order:**
   Follows the exact same lock order as the TypeScript backend to prevent deadlocks:
   1. `outbox_events` row (`eventId`) — `FOR UPDATE` (worker fencing + lease extension)
   2. `users` row (`candidateId`) — `FOR UPDATE`
   3. `waitlist_entries` row (`entryId`) — `FOR UPDATE`
   4. `interview_slots` row (`slotId`) — `FOR UPDATE`

   Within one transaction, the worker inserts `bookings (CONFIRMED)`, updates `interview_slots (BOOKED)`, updates `waitlist_entries (ASSIGNED)`, inserts `processed_events`, and updates `outbox_events (PROCESSED)` (clearing lease fields).

6. **Failure Handling:**
   - Unsupported event types or malformed payloads are marked `FAILED` (never silently marked `PROCESSED`).
   - Transient worker errors trigger exponential backoff up to `BACKOFF_MAX_SECONDS`.
   - No HTTP calls are made while holding database locks.

## Configuration & Startup

```bash
cd waitlist-service
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Set `DATABASE_URL` in `waitlist-service/.env` (supports both `mysql+pymysql://...` and Prisma-style `mysql://...`).

- **FastAPI server:** `uvicorn app.main:app --host 0.0.0.0 --port 8000`
- **Standalone worker:** `python -m app.worker`
- **Tests:** `pytest -v`
