# InterviewFlow Database Design (MySQL + Prisma)

## Overview

InterviewFlow uses **MySQL** with **Prisma ORM** (v6) to store users, interviewers, interview slots, booking history, waitlist entries, transactional outbox events, idempotency records, and hashed password reset tokens.

All `DateTime` columns are stored in **UTC** (MySQL `DATETIME(3)`).

## Tables & Relationships

| Model | Table | Purpose |
| --- | --- | --- |
| `User` | `users` | Candidates and administrators (`role`: `ADMIN`, `CANDIDATE`). Unique `email`. |
| `Interviewer` | `interviewers` | Interviewers who conduct sessions. Unique `email`. |
| `InterviewSlot` | `interview_slots` | Bookable time slots linked to an `Interviewer` (`status`: `AVAILABLE`, `BOOKED`, `CANCELLED`). |
| `Booking` | `bookings` | Full booking history for candidates and slots (`status`: `CONFIRMED`, `CANCELLED`, `RESCHEDULED`). |
| `WaitlistEntry` | `waitlist_entries` | FIFO waitlist entries per slot (`status`: `WAITING`, `ASSIGNED`, `CANCELLED`). |
| `OutboxEvent` | `outbox_events` | Transactional outbox events for reliable async processing (`status`: `PENDING`, `PROCESSING`, `PROCESSED`, `FAILED`). |
| `ProcessedEvent` | `processed_events` | Idempotency table tracking already-processed event IDs. Unique `eventId`. |
| `PasswordResetToken` | `password_reset_tokens` | Single-use password reset tokens storing only `tokenHash` (never plaintext). |

## Enforcing Active-Booking Rules Without Partial Unique Indexes

MySQL **does not** support PostgreSQL-style partial unique indexes such as:

```sql
-- Not supported in MySQL:
CREATE UNIQUE INDEX one_active_booking_per_candidate
  ON bookings (candidate_id) WHERE status = 'CONFIRMED';
```

Putting a normal `UNIQUE` constraint on `candidateId` or `slotId` would break core requirements:
- It would prevent storing historical `CANCELLED` or `RESCHEDULED` bookings.
- It would prevent a slot from being re-booked after a cancellation.

### Transactional Locking Strategy (Booking Service)

In the booking phase, the following invariants will be enforced atomically inside a Prisma interactive transaction using pessimistic row-level locks (`SELECT ... FOR UPDATE`):

1. **Consistent lock ordering** (prevents deadlocks under concurrency):
   - Lock the candidate row in `users` (`SELECT id FROM users WHERE id = ? FOR UPDATE`).
   - Lock the target slot row in `interview_slots` (`SELECT id, status FROM interview_slots WHERE id = ? FOR UPDATE`).
2. **Validate invariants while holding both locks:**
   - Ensure the slot status is `AVAILABLE`.
   - Query `bookings` for any existing row where `candidateId = ? AND status = 'CONFIRMED'`. If found, reject the booking.
   - Query `bookings` for any existing row where `slotId = ? AND status = 'CONFIRMED'`. If found, reject the booking.
3. **Commit atomically:**
   - Insert the new `Booking` with `status = 'CONFIRMED'`.
   - Update `InterviewSlot.status` to `BOOKED`.
   - Insert an `OutboxEvent` in the same transaction so downstream consumers (e.g., waitlist / notifications) stay consistent.

Because both reads and writes occur inside a single transaction guarded by `FOR UPDATE` locks:
- Two concurrent requests from the same candidate serialize on the `users` row lock — only one can create a `CONFIRMED` booking.
- Two concurrent requests for the same slot serialize on the `interview_slots` row lock — only one can book the slot.
- Cancelled bookings remain in `bookings` for audit/history, while the slot returns to `AVAILABLE` and can be booked again.

## Security Notes

- `PasswordResetToken` stores only a cryptographic hash (`tokenHash`), never the raw token.
- `DATABASE_URL` is configured via environment variables (`.env`), excluded from Git.
- `GET /health/db` returns a minimal `{ status, database }` JSON payload without exposing credentials or internal error traces.
