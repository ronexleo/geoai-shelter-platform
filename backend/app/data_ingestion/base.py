"""Base class for external data ingestion connectors with provenance and health tracking."""
from __future__ import annotations

import logging
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any

import httpx

from app.core.config import get_settings
from app.database import db

log = logging.getLogger(__name__)


class BaseConnector(ABC):
    source_key: str

    def http_client(self, timeout: float = 25.0) -> httpx.AsyncClient:
        s = get_settings()
        return httpx.AsyncClient(
            headers={"User-Agent": s.http_user_agent},
            timeout=timeout,
            follow_redirects=True,
        )

    @abstractmethod
    async def ingest(self) -> dict[str, Any]:
        """Run ingestion and return {'records': int, 'status': 'ok'|'restricted'|'degraded'|'unavailable', 'note': str}."""

    async def run(self) -> dict[str, Any]:
        run_id = await db.fetchval(
            "INSERT INTO ingestion_runs (source_key, status) VALUES ($1, 'running') RETURNING run_id",
            self.source_key,
        )
        now = datetime.now(timezone.utc)
        try:
            result = await self.ingest()
            status = result.get("status", "ok")
            records = int(result.get("records", 0))
            note = result.get("note")
            run_status = "ok" if status in ("ok", "degraded") else "skipped" if status == "restricted" else "error"
            await db.execute(
                """
                UPDATE ingestion_runs
                SET finished_at = now(), status = $2, records = $3, error = $4
                WHERE run_id = $1
                """,
                run_id, run_status, records, note if status != "ok" else None,
            )
            await db.execute(
                """
                UPDATE data_sources
                SET status = $2,
                    last_attempt_at = $3,
                    last_success_at = CASE WHEN $2 IN ('ok', 'degraded') THEN $3 ELSE last_success_at END,
                    last_error = CASE WHEN $2 = 'ok' THEN NULL ELSE $4 END,
                    records_last_run = $5
                WHERE source_key = $1
                """,
                self.source_key, status, now, note, records,
            )
            return {"source": self.source_key, "status": status, "records": records, "note": note}
        except Exception as exc:
            err = f"{type(exc).__name__}: {str(exc)[:300]}"
            log.warning("Ingestion failed for %s: %s", self.source_key, err)
            await db.execute(
                "UPDATE ingestion_runs SET finished_at = now(), status = 'error', error = $2 WHERE run_id = $1",
                run_id, err,
            )
            await db.execute(
                """
                UPDATE data_sources
                SET status = 'unavailable', last_attempt_at = $2, last_error = $3
                WHERE source_key = $1
                """,
                self.source_key, now, err,
            )
            return {"source": self.source_key, "status": "unavailable", "records": 0, "error": err}
