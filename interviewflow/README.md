# InterviewFlow

InterviewFlow is a production-minded interview scheduling and booking platform featuring a **Node.js + Express + TypeScript** backend, **MySQL + Prisma ORM** database, **Python + FastAPI** transactional-outbox waitlist worker, and **React + Vite + TypeScript** frontend.

## Features

- **Authentication & Security:** Candidate registration (hardcoded `CANDIDATE` role), bcrypt password hashing (cost 12, 72 UTF-8 byte cap), JWT Bearer auth, individual logout revocation (`revoked_tokens`), password reset with SHA-256 hashed tokens and global `tokenVersion` revocation, login & forgot-password rate limiting.
- **Role-Based Access Control:** Separate `ADMIN` and `CANDIDATE` routes protected by `authenticate` and `authorizeRoles`.
- **Admin Scheduling:** Interviewer and slot CRUD with UTC interval overlap prevention using InnoDB row-level locks (`FOR UPDATE`).
- **Candidate Booking:** Available slot discovery, booking, cancellation, and atomic rescheduling with history preservation and concurrency safety.
- **Transactional Outbox & Waitlist Service:** Cancelling a `CONFIRMED` booking emits a `BOOKING_CANCELLED` outbox event atomically; the Python worker claims events with `FOR UPDATE SKIP LOCKED`, enforces leases and worker fencing, guarantees idempotency via `processed_events`, and assigns freed slots in FIFO order.
- **Frontend:** Responsive React + Tailwind CSS portal for auth, candidate booking/rescheduling/cancellation, and admin interviewer/slot management.

## Architecture & Tech Stack

- **Backend (`backend/`):** Node.js, TypeScript, Express 5, Prisma 6, MySQL 8, Zod, bcrypt, jsonwebtoken, Helmet, CORS, express-rate-limit, Swagger UI
- **Waitlist Service (`waitlist-service/`):** Python 3, FastAPI, SQLAlchemy 2, PyMySQL, pytest
- **Frontend (`frontend/`):** Vite, React 19, TypeScript, React Router, Tailwind CSS 4, Vitest, React Testing Library

## Repository Structure

```text
interviewflow/
├── backend/            # Express + TypeScript + Prisma API (port 5000)
├── waitlist-service/   # Python FastAPI service + standalone worker (port 8000)
├── frontend/           # React + Vite + TypeScript app (port 5173)
├── docs/               # OpenAPI spec, ER diagram, architecture docs
├── .env.example
└── README.md
```

## Prerequisites

- **Node.js** 20+ and npm
- **MySQL** 8.0+
- **Python** 3.11+ (with `venv` and `pip`)

## Environment Setup

Copy the example env files and configure local values (never commit `.env` files):

1. **Backend (`backend/.env` from `backend/.env.example`):**
   - `PORT=5000`
   - `NODE_ENV=development`
   - `DATABASE_URL="mysql://USER:PASSWORD@localhost:3306/interviewflow"`
   - `JWT_SECRET=<strong-random-secret-at-least-32-chars>`
   - `JWT_EXPIRES_IN=15m`
   - `REFRESH_TOKEN_EXPIRES_IN=7d` *(reserved; refresh tokens are not currently implemented)*
2. **Waitlist Service (`waitlist-service/.env` from `waitlist-service/.env.example`):**
   - `DATABASE_URL=mysql+pymysql://USER:PASSWORD@localhost:3306/interviewflow`
   - `POLL_INTERVAL_SECONDS=2.0`
   - `LEASE_DURATION_SECONDS=60`
   - `MAX_EVENT_ATTEMPTS=5`
   - `BACKOFF_BASE_SECONDS=1.0`
   - `BACKOFF_MAX_SECONDS=15.0`
   - `PORT=8000`
3. **Frontend (`frontend/.env` from `frontend/.env.example`):**
   - `VITE_API_BASE_URL=http://localhost:5000`

## Database Setup & Migrations

From `backend/`:

```bash
npm install
npm run prisma:generate
npm run prisma:migrate
```

Optional database GUI:

```bash
npm run prisma:studio
```

## Starting All Three Services (Separate Terminals)

1. **Backend API (`http://localhost:5000`):**
   ```bash
   cd backend
   npm run dev
   ```
2. **Python Waitlist Worker (and optional health server):**
   ```bash
   cd waitlist-service
   python -m venv .venv
   .venv\Scripts\Activate.ps1   # Windows PowerShell
   pip install -r requirements.txt
   python -m app.worker
   ```
   Optional FastAPI health server (`http://localhost:8000/health` and `/health/db`):
   ```bash
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
3. **React Frontend (`http://localhost:5173`):**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

## Build & Test Commands

- **Backend build:** `cd backend && npm run build`
- **Backend tests:** `cd backend && npm test`
- **Python tests:** `cd waitlist-service && .venv\Scripts\python.exe -m pytest -v`
- **Frontend build:** `cd frontend && npm run build`
- **Frontend tests:** `cd frontend && npm test`

## Documentation & Diagrams

- **Swagger UI:** `http://localhost:5000/api-docs` (served from [docs/openapi.yaml](docs/openapi.yaml))
- **ER Diagram:** [docs/database-diagram.md](docs/database-diagram.md)
- **Database Design:** [docs/database-design.md](docs/database-design.md)
- **Concurrency & Security:** [docs/concurrency-and-security.md](docs/concurrency-and-security.md)
- **Waitlist Service:** [docs/waitlist-service.md](docs/waitlist-service.md)

## Known Limitations & Design Trade-offs

- **No refresh tokens** are implemented; users re-authenticate after the access token expires (`JWT_EXPIRES_IN`, default `15m`).
- **Waitlist UI** is deferred until candidate endpoints for listing `BOOKED` slots and a candidate's own waitlist entries are added.
- **No partial unique indexes in MySQL:** Active-booking invariants rely on consistent InnoDB `FOR UPDATE` row locking across all booking/slot/waitlist write paths.
- **No email delivery:** Password reset tokens are logged to the backend console in non-production environments only.
- **Frontend token storage:** JWTs are stored in `localStorage` because the backend uses Bearer tokens rather than `HttpOnly` cookies.
