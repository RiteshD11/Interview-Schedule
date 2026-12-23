# InterviewFlow Waitlist Service

Python + FastAPI service and standalone background worker for processing pending `outbox_events` and assigning freed interview slots to waitlisted candidates in FIFO order.

## Setup

```bash
cd waitlist-service
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

Copy `.env.example` to `.env` and configure `DATABASE_URL` (supports either `mysql+pymysql://...` or Prisma-style `mysql://...`).

## Running

Start the FastAPI health/status server:

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Start the standalone waitlist event worker:

```bash
python -m app.worker
```

## Health Endpoints

- `GET /health` — service liveness check
- `GET /health/db` — MySQL connectivity check

## Running Tests

```bash
pytest -v
```
