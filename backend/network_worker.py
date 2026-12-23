import logging
import signal
import threading
import time

from core.config import settings
from db.session import SessionLocal
from services.ai_auto_triage import sync_active_incidents_and_triage
from services.network_sync import sync_all

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("network-sync")
_stop_event = threading.Event()


def _handle_shutdown(signum: int, _frame: object) -> None:
    logger.info("Menerima sinyal %s, menghentikan network-worker secara bersih", signum)
    _stop_event.set()


def run() -> None:
    signal.signal(signal.SIGTERM, _handle_shutdown)
    signal.signal(signal.SIGINT, _handle_shutdown)
    while not _stop_event.is_set():
        started = time.monotonic()
        try:
            with SessionLocal() as db:
                sync_all(db)
        except Exception:
            logger.exception("Sinkronisasi monitoring gagal")

        if settings.ai_auto_triage_enabled and not _stop_event.is_set():
            try:
                with SessionLocal() as db:
                    sync_active_incidents_and_triage(
                        db,
                        run_probes=True,
                        notify_telegram=True,
                    )
            except Exception:
                logger.exception("Auto-triage insiden gagal")

        elapsed = time.monotonic() - started
        _stop_event.wait(max(1, settings.network_sync_interval_seconds - elapsed))


if __name__ == "__main__":
    run()
