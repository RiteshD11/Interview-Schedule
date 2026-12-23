from __future__ import annotations

import logging
import signal
import time

from app.config import get_settings
from app.database import get_session_factory
from app.waitlist_service import process_next_event

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger(__name__)


def run_worker() -> None:
    settings = get_settings()
    stop_requested = False

    def _handle_shutdown(signum: int, _frame: object) -> None:
        nonlocal stop_requested
        logger.info("Received signal %s; shutting down waitlist worker gracefully...", signum)
        stop_requested = True

    signal.signal(signal.SIGINT, _handle_shutdown)
    signal.signal(signal.SIGTERM, _handle_shutdown)

    session_factory = get_session_factory()
    backoff_seconds = settings.backoff_base_seconds

    logger.info(
        "Waitlist worker started (poll_interval=%.2fs, lease=%.0fs, max_attempts=%d)",
        settings.poll_interval_seconds,
        settings.lease_duration_seconds,
        settings.max_event_attempts,
    )

    while not stop_requested:
        try:
            result = process_next_event(
                session_factory,
                max_attempts=settings.max_event_attempts,
                lease_seconds=settings.lease_duration_seconds,
            )
            # Reset backoff after any healthy DB cycle.
            backoff_seconds = settings.backoff_base_seconds

            if result is None:
                time.sleep(settings.poll_interval_seconds)
            else:
                logger.info("Processed outbox event result=%s", result.get("status"))
        except Exception as exc:
            logger.error(
                "Worker cycle failed (%s); retrying in %.2fs",
                type(exc).__name__,
                backoff_seconds,
            )
            time.sleep(backoff_seconds)
            backoff_seconds = min(backoff_seconds * 2, settings.backoff_max_seconds)

    logger.info("Waitlist worker stopped cleanly.")


if __name__ == "__main__":
    run_worker()
