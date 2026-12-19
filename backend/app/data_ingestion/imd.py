"""India Meteorological Department (IMD) direct JSON API connector.

IMD's direct JSON endpoints (e.g. mausam.imd.gov.in/api/warnings_district_api.php) enforce
server-side IP whitelisting and return 'Failed to connect to API Server' for non-whitelisted IPs.
This connector probes honestly and records 'restricted' if blocked, never faking data.
Official IMD warnings are still ingested via NDMA SACHET CAP (ndma_sachet.py).
"""
from __future__ import annotations

from typing import Any

from app.data_ingestion.base import BaseConnector

IMD_DISTRICT_URL = "https://mausam.imd.gov.in/api/warnings_district_api.php"


class IMDDirectConnector(BaseConnector):
    source_key = "imd_api"

    async def ingest(self) -> dict[str, Any]:
        async with self.http_client(timeout=15.0) as client:
            resp = await client.get(IMD_DISTRICT_URL)
            text = resp.text.strip()
            if "Failed to connect to API Server" in text or resp.status_code in (401, 403):
                return {
                    "records": 0,
                    "status": "restricted",
                    "note": (
                        "IMD direct JSON API requires IP whitelisting with IMD. "
                        "IMD regional warnings are still received through the NDMA SACHET CAP feed."
                    ),
                }
            # If deployed from a whitelisted IP, parse JSON array of district warnings
            data = resp.json()
            count = len(data) if isinstance(data, list) else 0
            return {"records": count, "status": "ok"}
