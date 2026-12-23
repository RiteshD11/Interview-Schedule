# InterviewFlow Concurrency & Security Architecture

## Core Database Invariants

1. **Invariant A — One active booking per slot:** A slot cannot have more than one `CONFIRMED` booking.
2. **Invariant B — One active booking per candidate:** A candidate cannot have more than one `CONFIRMED` booking.
3. **Invariant C — Slot status matches booking state:**
   - Active `CONFIRMED` booking ⇔ `interview_slots.status = BOOKED`
   - No active booking ⇒ `interview_slots.status = AVAILABLE` (or `CANCELLED` if intentionally cancelled)
4. **Invariant D — History preservation:** `CANCELLED` and `RESCHEDULED` bookings are never deleted or overwritten.
5. **Invariant E — No overlapping active slots per interviewer:** For any interviewer and any two non-`CANCELLED` slots `A` and `B`, `A.startTime < B.endTime AND A.endTime > B.startTime` must be false.

> MySQL does **not** support PostgreSQL-style partial unique indexes. Active-booking uniqueness and history preservation are enforced together via InnoDB `FOR UPDATE` row locks inside transactions rather than normal unique constraints on `bookings.candidateId` or `bookings.slotId`.

## Mutation Paths & Lock Ordering

| Service / Operation | Transaction | Lock Order (`FOR UPDATE`) |
| --- | --- | --- |
| `booking.createBooking` | Yes | `users (candidateId)` → `interview_slots (slotId)` |
| `booking.cancelCandidateBooking` | Yes | `users (candidateId)` → `interview_slots (slotId)` |
| `booking.rescheduleCandidateBooking` | Yes | `users (candidateId)` → `interview_slots ([oldSlotId, newSlotId] sorted)` |
| `slot.createSlot` | Yes | `interviewers (interviewerId)` |
| `slot.updateSlot` | Yes | `interview_slots (slotId)` → `interviewers ([old, next] sorted)` |
| `slot.deleteSlot` | Yes | `interview_slots (slotId)` |
| `auth.resetPassword` | Yes | Conditional `updateMany` on `password_reset_tokens` + `users.tokenVersion` increment |

All transactions are short, strictly DB-only (zero external network calls while holding locks), and wrapped in `runWithDeadlockRetry` (bounded 3 retries with jittered backoff for transient Prisma `P2034` / MySQL `1213` deadlocks only; business `HttpError` conflicts are never retried).

## Hardening Fix Applied in Phase 7

During the Phase 7 audit, a real invariant gap was identified and fixed in `slot.service.ts` → `updateSlot`:
- Previously, an admin `PATCH /api/admin/slots/:id` could manually override `status` to `AVAILABLE`/`CANCELLED` on a slot with an active `CONFIRMED` booking, or set `status` to `BOOKED` on a slot with no `CONFIRMED` booking (violating Invariant C and indirectly enabling double-booking).
- **Fix:** While holding the `interview_slots` `FOR UPDATE` lock, `updateSlot` now checks for an active `CONFIRMED` booking and rejects invalid status transitions with HTTP `409 Conflict`.

## Security Controls Verified

- **Authentication:** JWT signed with `sub`, `role`, `jti`, `tv` (token version); `authenticate` checks signature, expiry, `revoked_tokens` (`jti`), and `users.tokenVersion === tv`.
- **Password handling:** `bcrypt` (cost 12), UTF-8 byte-length capped at 72 bytes (`Buffer.byteLength`) in both Zod validation and auth service before hashing/comparing; timing-safe dummy hash compare on unknown login email.
- **Password reset:** 32-byte CSPRNG token stored only as SHA-256 hash; atomic consume via conditional `updateMany` + `tokenVersion` increment revoking all prior access tokens.
- **RBAC & IDOR:** `authorizeRoles` runs strictly after `authenticate`; candidate ID is always derived from `req.auth.userId`; accessing/cancelling/rescheduling another candidate's booking returns `404`.
- **Rate limiting:** Applied to `POST /api/auth/login` (10 / 15 min) and `POST /api/auth/forgot-password` (5 / 15 min).
- **Error hygiene:** Centralized `errorHandler` hides stack traces in production and suppresses raw Prisma error messages from clients.

## Known Limitations

- Because MySQL lacks partial unique indexes and exclusion constraints, concurrency guarantees depend on **all** future write paths acquiring the same `FOR UPDATE` row locks.
- `Interviewer` does not currently have an `isActive` column, so interviewers with existing slot history cannot be deleted (`409`).
- `interview_slots` has `@@unique([interviewerId, startTime, endTime])`, which prevents recreating an identical time range after a previous slot is `CANCELLED`.
