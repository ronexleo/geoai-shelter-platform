"""Open-Meteo Flood API (Copernicus GloFAS v4) and Copernicus DEM GLO-90 Elevation connectors.

Both outputs are explicitly stored as MODEL data (never as official warnings).
"""
from __future__ import annotations

import asyncio
from typing import Any

from app.data_ingestion.base import BaseConnector
from app.database import db

FLOOD_URL = "https://flood-api.open-meteo.com/v1/flood"
ELEV_URL = "https://api.open-meteo.com/v1/elevation"


class OpenMeteoFloodConnector(BaseConnector):
    source_key = "openmeteo_flood"

    async def ingest(self) -> dict[str, Any]:
        shelters = await db.fetch("SELECT shelter_id, latitude, longitude FROM shelters LIMIT 60")
        if not shelters:
            return {"records": 0, "status": "ok"}

        sem = asyncio.Semaphore(4)
        updated = 0

        async with self.http_client(timeout=20.0) as client:
            async def fetch_for_shelter(row) -> bool:
                async with sem:
                    r = await client.get(
                        FLOOD_URL,
                        params={
                            "latitude": round(row["latitude"], 4),
                            "longitude": round(row["longitude"], 4),
                            "daily": "river_discharge,river_discharge_mean,river_discharge_max",
                            "forecast_days": 5,
                        },
                    )
                    if r.status_code != 200:
                        return False
                    data = r.json()
                    daily = data.get("daily") or {}
                    discharges = [x for x in (daily.get("river_discharge") or []) if x is not None]
                    means = [x for x in (daily.get("river_discharge_mean") or []) if x is not None]
                    maxes = [x for x in (daily.get("river_discharge_max") or []) if x is not None]
                    peak = max(maxes) if maxes else (max(discharges) if discharges else None)
                    baseline = (sum(means) / len(means)) if means else None
                    ratio = round(peak / baseline, 2) if (peak is not None and baseline and baseline > 0.1) else None
                    details = {
                        "peak_discharge_m3s": peak,
                        "mean_discharge_m3s": round(baseline, 2) if baseline is not None else None,
                        "ratio_to_mean": ratio,
                        "dates": daily.get("time") or [],
                        "model": "Copernicus GloFAS v4 via Open-Meteo (model forecast, not official warning)",
                    }
                    await db.execute(
                        """
                        INSERT INTO model_indicators (shelter_id, indicator, value, details, source, fetched_at)
                        VALUES ($1, 'river_discharge_ratio', $2, $3, 'openmeteo_flood', now())
                        ON CONFLICT (shelter_id, indicator) DO UPDATE SET
                            value = EXCLUDED.value,
                            details = EXCLUDED.details,
                            fetched_at = now()
                        """,
                        row["shelter_id"], ratio, details,
                    )
                    return True

            results = await asyncio.gather(*(fetch_for_shelter(r) for r in shelters), return_exceptions=True)
            updated = sum(1 for x in results if x is True)

        return {"records": updated, "status": "ok" if updated else "degraded"}


class OpenMeteoElevationConnector(BaseConnector):
    source_key = "openmeteo_elevation"

    async def ingest(self) -> dict[str, Any]:
        rows = await db.fetch("SELECT shelter_id, latitude, longitude FROM shelters WHERE elevation_m IS NULL LIMIT 100")
        if not rows:
            return {"records": 0, "status": "ok"}

        lats = ",".join(str(round(r["latitude"], 5)) for r in rows)
        lons = ",".join(str(round(r["longitude"], 5)) for r in rows)
        async with self.http_client(timeout=20.0) as client:
            r = await client.get(ELEV_URL, params={"latitude": lats, "longitude": lons})
            r.raise_for_status()
            elevs = r.json().get("elevation") or []

        count = 0
        for row, elev in zip(rows, elevs):
            if elev is None:
                continue
            await db.execute(
                "UPDATE shelters SET elevation_m = $2, elevation_source = 'openmeteo_elevation' WHERE shelter_id = $1",
                row["shelter_id"], float(elev),
            )
            count += 1
        return {"records": count, "status": "ok"}
