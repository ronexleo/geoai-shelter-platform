"""Ingestion orchestrator & periodic background runner."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from app.data_ingestion.gdacs import GDACSConnector
from app.data_ingestion.imd import IMDDirectConnector
from app.data_ingestion.ndma_sachet import NDMASachetConnector
from app.data_ingestion.openmeteo import OpenMeteoElevationConnector, OpenMeteoFloodConnector
from app.data_ingestion.osm_overpass import OSMOverpassConnector
from app.data_ingestion.usgs import USGSEarthquakeConnector

log = logging.getLogger(__name__)


async def run_all_connectors(include_overpass: bool = False) -> list[dict[str, Any]]:
    connectors = [
        NDMASachetConnector(),
        IMDDirectConnector(),
        GDACSConnector(),
        USGSEarthquakeConnector(),
        OpenMeteoFloodConnector(),
        OpenMeteoElevationConnector(),
    ]
    if include_overpass:
        connectors.append(OSMOverpassConnector())
    results = await asyncio.gather(*(c.run() for c in connectors), return_exceptions=True)
    out: list[dict[str, Any]] = []
    for r in results:
        if isinstance(r, Exception):
            log.warning("Connector raised unexpected error: %s", r)
            out.append({"status": "unavailable", "error": str(r)})
        else:
            out.append(r)
    return out


async def ingestion_loop(interval_minutes: int, on_complete=None) -> None:
    while True:
        try:
            res = await run_all_connectors(include_overpass=False)
            log.info("Scheduled ingestion completed: %s", res)
            if on_complete is not None:
                await on_complete(res)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            log.warning("Scheduled ingestion loop error: %s", exc)
        await asyncio.sleep(max(5, interval_minutes) * 60)


if __name__ == "__main__":
    from app.database import db

    async def _main() -> None:
        await db.init_pool()
        try:
            res = await run_all_connectors(include_overpass=False)
            for item in res:
                print(item)
        finally:
            await db.close_pool()

    asyncio.run(_main())

