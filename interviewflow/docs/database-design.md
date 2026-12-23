# InterviewFlow Database Design (MySQL + Prisma)

InterviewFlow uses **MySQL 8.0** with **Prisma ORM** (`v6.19.3`) shared between the Node.js/TypeScript backend and the Python/FastAPI waitlist service. All `DateTime` columns are stored in **UTC** (`DATETIME(3)`).

See [database-diagram.md](database-diagram.md) for the complete Mermaid ER diagram.

## Models (9 Tables)

| Model | Table | Key Columns, Constraints & Relations |
| --- | --- | --- |
| `User` | `users` | PK `id` (UUID), unique `email`, `passwordHash` (bcrypt cost 12), `role` (`UserRole`), `tokenVersion` (`Int @default(0)`). `@@index([role])`. |
| `Interviewer` | `interviewers` | PK `id` (UUID), unique `email`, `name`. |
| `InterviewSlot` | `interview_slots` | PK `id`, FK `interviewerId` → `interviewers` (`RESTRICT`), `startTime`, `endTime`, `status` (`SlotStatus`). `@@unique([interviewerId, startTime, endTime])`, `@@index([interviewerId, startTime])`, `@@index([status, startTime])`. |
| `Booking` | `bookings` | PK `id`, FK `candidateId` → `users` (`RESTRICT`), FK `slotId` → `interview_slots` (`RESTRICT`), `status` (`BookingStatus`). `@@index([candidateId, status])`, `@@index([slotId, status])`, `@@index([createdAt])`. |
| `WaitlistEntry` | `waitlist_entries` | PK `id`, FK `candidateId` → `users` (`CASCADE`), FK `slotId` → `interview_slots` (`CASCADE`), `status` (`WaitlistStatus`). `@@index([slotId, status, createdAt])`, `@@index([candidateId, status])`. |
| `OutboxEvent` | `outbox_events` | PK `id`, `eventType`, `aggregateId` (logical ref, no FK), `payload` (`Json`), `status` (`OutboxStatus`), `attempts`, `claimedAt?`, `leaseExpiresAt?`, `workerId?`, `createdAt`, `processedAt?`. `@@index([status, createdAt])`, `@@index([status, leaseExpiresAt])`, `@@index([aggregateId])`, `@@index([eventType])`. |
| `ProcessedEvent` | `processed_events` | PK `id`, unique `eventId`, `processedAt`. Guarantees idempotent outbox consumption. |
| `PasswordResetToken` | `password_reset_tokens` | PK `id`, FK `userId` → `users` (`CASCADE`), unique `tokenHash` (SHA-256), `expiresAt`, `usedAt?`. `@@index([userId, expiresAt])`, `@@index([expiresAt])`. |
| `RevokedToken` | `revoked_tokens` | PK `id`, unique `jti`, FK `userId` → `users` (`CASCADE`), `expiresAt`, `revokedAt`. `@@index([userId])`, `@@index([expiresAt])`. |

## Enums

- `UserRole`: `ADMIN`, `CANDIDATE`
- `SlotStatus`: `AVAILABLE`, `BOOKED`, `CANCELLED`
- `BookingStatus`: `CONFIRMED`, `CANCELLED`, `RESCHEDULED`
- `WaitlistStatus`: `WAITING`, `ASSIGNED`, `CANCELLED`
- `OutboxStatus`: `PENDING`, `PROCESSING`, `PROCESSED`, `FAILED`

## Enforcing Active-Booking Rules Without Partial Unique Indexes

MySQL **does not** support PostgreSQL-style partial unique indexes. Adding a normal `UNIQUE` constraint on `bookings.candidateId` or `bookings.slotId` would prevent keeping `CANCELLED`/`RESCHEDULED` history and prevent re-booking cancelled slots.

All booking, scheduling, and waitlist mutations enforce invariants inside InnoDB transactions using pessimistic row-level locks (`SELECT ... FOR UPDATE`) in deterministic order:

- **Booking / Cancel / Reschedule (TS):** `users (candidateId)` → `interview_slots` (sorted IDs) → `INSERT outbox_events` (on cancel releasing a `BOOKED` slot).
- **Slot Create / Update (TS):** `interviewers` (create) or `interview_slots` → `interviewers` sorted (update).
- **Waitlist Worker Assignment (Python):** `outbox_events (eventId)` (lease fencing + extension) → `users (candidateId)` → `waitlist_entries (entryId)` → `interview_slots (slotId)`.

Transient deadlock/write-conflict errors (`P2034` / MySQL `1213`) are retried up to 3 times with jittered backoff in `backend/src/utils/transaction.ts`.

## Transactional Outbox & Python Waitlist Flow

1. When a candidate cancels a `CONFIRMED` booking, `cancelCandidateBooking` atomically marks the booking `CANCELLED`, sets the slot to `AVAILABLE`, and inserts a `PENDING` `BOOKING_CANCELLED` row into `outbox_events`.
2. The standalone Python worker (`waitlist-service/app/worker.py`) polls MySQL using `FOR UPDATE SKIP LOCKED` to claim `PENDING` or lease-expired `PROCESSING` events (`claimedAt`, `leaseExpiresAt`, unique `workerId`).
3. Inside one assignment transaction, the worker fences on `workerId`, checks `processed_events.eventId` for idempotency, selects the oldest eligible `WAITING` candidate (FIFO), assigns the slot, updates `waitlist_entries` to `ASSIGNED`, writes `processed_events`, and marks `outbox_events` `PROCESSED` (clearing lease metadata).
4. Exhausted expired claims are reaped to `FAILED` with lease metadata cleared.

## Token Revocation & Security

- Individual logout persists the JWT `jti` in `revoked_tokens`.
- Password reset atomically consumes the `PasswordResetToken` (SHA-256 `tokenHash` only), updates `passwordHash`, and increments `User.tokenVersion` to invalidate all prior access tokens.
- `DATABASE_URL` and `JWT_SECRET` are supplied via environment variables excluded from Git.
