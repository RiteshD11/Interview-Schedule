from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv

# Load waitlist-service/.env first, then optionally fall back to backend/.env or root .env.
_SERVICE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(_SERVICE_DIR / ".env")
load_dotenv(_SERVICE_DIR.parent / "backend" / ".env")
load_dotenv(_SERVICE_DIR.parent / ".env")


def normalize_database_url(raw_url: str) -> str:
    """Convert Prisma-style mysql:// URLs into SQLAlchemy mysql+pymysql:// URLs."""
    url = raw_url.strip()
    if not url:
        raise ValueError("DATABASE_URL is not configured")

    if url.startswith("mysql://"):
        url = "mysql+pymysql://" + url[len("mysql://") :]

    # Drop Prisma-specific query parameters (e.g. schema, connection_limit) unsupported by PyMySQL.
    parts = urlsplit(url)
    if parts.query:
        filtered = [
            (k, v)
            for k, v in parse_qsl(parts.query, keep_blank_values=True)
            if k not in {"schema", "connection_limit", "pool_timeout", "socket_timeout"}
        ]
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))

    return url


@dataclass(frozen=True)
class Settings:
    database_url: str
    poll_interval_seconds: float
    lease_duration_seconds: int
    max_event_attempts: int
    backoff_base_seconds: float
    backoff_max_seconds: float
    port: int


def get_settings() -> Settings:
    raw_url = os.getenv("DATABASE_URL", "")
    normalized_url = normalize_database_url(raw_url)
    return Settings(
        database_url=normalized_url,
        poll_interval_seconds=float(os.getenv("POLL_INTERVAL_SECONDS", "2.0")),
        lease_duration_seconds=int(os.getenv("LEASE_DURATION_SECONDS", "60")),
        max_event_attempts=int(os.getenv("MAX_EVENT_ATTEMPTS", "5")),
        backoff_base_seconds=float(os.getenv("BACKOFF_BASE_SECONDS", "1.0")),
        backoff_max_seconds=float(os.getenv("BACKOFF_MAX_SECONDS", "15.0")),
        port=int(os.getenv("PORT", "8000")),
    )
