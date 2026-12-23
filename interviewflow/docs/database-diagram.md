# InterviewFlow Database ER Diagram

Matches `backend/prisma/schema.prisma` (9 models, 5 enums, MySQL).

```mermaid
erDiagram
    USERS ||--o{ BOOKINGS : "places (RESTRICT)"
    USERS ||--o{ WAITLIST_ENTRIES : "joins (CASCADE)"
    USERS ||--o{ PASSWORD_RESET_TOKENS : "owns (CASCADE)"
    USERS ||--o{ REVOKED_TOKENS : "revokes (CASCADE)"
    INTERVIEWERS ||--o{ INTERVIEW_SLOTS : "hosts (RESTRICT)"
    INTERVIEW_SLOTS ||--o{ BOOKINGS : "has (RESTRICT)"
    INTERVIEW_SLOTS ||--o{ WAITLIST_ENTRIES : "queues (CASCADE)"

    USERS {
        string id PK "UUID"
        string name
        string email UK "unique"
        string passwordHash
        enum role "ADMIN | CANDIDATE (idx)"
        int tokenVersion "default 0"
        datetime createdAt "UTC"
        datetime updatedAt "UTC"
    }

    INTERVIEWERS {
        string id PK "UUID"
        string name
        string email UK "unique"
        datetime createdAt "UTC"
        datetime updatedAt "UTC"
    }

    INTERVIEW_SLOTS {
        string id PK "UUID"
        string interviewerId FK "RESTRICT; uk/idx with startTime"
        datetime startTime "UTC"
        datetime endTime "UTC"
        enum status "AVAILABLE | BOOKED | CANCELLED (idx)"
        datetime createdAt "UTC"
        datetime updatedAt "UTC"
    }

    BOOKINGS {
        string id PK "UUID"
        string candidateId FK "RESTRICT; idx(candidateId, status)"
        string slotId FK "RESTRICT; idx(slotId, status)"
        enum status "CONFIRMED | CANCELLED | RESCHEDULED"
        datetime createdAt "UTC (idx)"
        datetime updatedAt "UTC"
    }

    WAITLIST_ENTRIES {
        string id PK "UUID"
        string candidateId FK "CASCADE; idx(candidateId, status)"
        string slotId FK "CASCADE; idx(slotId, status, createdAt)"
        enum status "WAITING | ASSIGNED | CANCELLED"
        datetime createdAt "UTC"
        datetime updatedAt "UTC"
    }

    OUTBOX_EVENTS {
        string id PK "UUID"
        string eventType "idx"
        string aggregateId "logical ref only (no FK, idx)"
        json payload
        enum status "PENDING | PROCESSING | PROCESSED | FAILED"
        int attempts "default 0"
        datetime claimedAt "nullable UTC"
        datetime leaseExpiresAt "nullable UTC; idx(status, leaseExpiresAt)"
        string workerId "nullable claim ID"
        datetime createdAt "UTC; idx(status, createdAt)"
        datetime processedAt "nullable UTC"
    }

    PROCESSED_EVENTS {
        string id PK "UUID"
        string eventId UK "unique idempotency key"
        datetime processedAt "UTC"
    }

    PASSWORD_RESET_TOKENS {
        string id PK "UUID"
        string userId FK "CASCADE; idx(userId, expiresAt)"
        string tokenHash UK "unique SHA-256 hash"
        datetime expiresAt "UTC (idx)"
        datetime usedAt "nullable UTC"
        datetime createdAt "UTC"
    }

    REVOKED_TOKENS {
        string id PK "UUID"
        string jti UK "unique JWT ID"
        string userId FK "CASCADE (idx)"
        datetime expiresAt "UTC (idx)"
        datetime revokedAt "UTC"
    }
```

## Notes on Constraints & Logical References

- **Foreign keys (enforced by MySQL):** All relationships drawn in the diagram above are real foreign-key constraints defined in Prisma migrations.
- **Logical references (no FK):**
  - `outbox_events.aggregateId` logically stores the source booking ID (e.g. for `BOOKING_CANCELLED`) so the outbox remains decoupled from domain tables.
  - `processed_events.eventId` is a `UNIQUE` identifier matching `outbox_events.id` for idempotent consumption.
- **Unique & composite constraints:**
  - `users(email)`, `interviewers(email)`, `processed_events(eventId)`, `password_reset_tokens(tokenHash)`, `revoked_tokens(jti)`
  - `interview_slots(interviewerId, startTime, endTime)`
- **Why no unique constraint on `bookings.candidateId` or `bookings.slotId`:** MySQL does not support PostgreSQL-style partial unique indexes. Active-booking uniqueness is enforced transactionally with InnoDB `FOR UPDATE` locks while keeping `CANCELLED` and `RESCHEDULED` rows intact.
