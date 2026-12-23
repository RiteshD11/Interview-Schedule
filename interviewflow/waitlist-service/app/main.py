from __future__ import annotations

from fastapi import FastAPI
from fastapi.responses import JSONResponse

from app.database import check_database_connection

app = FastAPI(title="InterviewFlow Waitlist Service", version="1.0.0")


@app.get("/health")
def health() -> dict[str, str]:
    return {
        "status": "success",
        "message": "InterviewFlow Waitlist Service is running",
    }


@app.get("/health/db")
def health_db() -> JSONResponse:
    if not check_database_connection():
        return JSONResponse(
            status_code=503,
            content={"status": "error", "database": "disconnected"},
        )
    return JSONResponse(
        status_code=200,
        content={"status": "success", "database": "connected"},
    )
