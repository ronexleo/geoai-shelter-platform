"""OpenStreetMap Overpass + Nominatim live geocoding and real facility discovery.

IMPORTANT: Presence in OpenStreetMap never implies operational status, capacity, or
structural safety. Real OSM buildings discovered via Nominatim/Overpass are stored with
real coordinates and attribution.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from app.core.config import get_settings
from app.data_ingestion.base import BaseConnector
from app.database import db

log = logging.getLogger(__name__)


class OSMOverpassConnector(BaseConnector):
    source_key = "osm_overpass"

    def __init__(self, center_lat: float = 20.27, center_lon: float = 85.83, radius_m: int = 25000):
        self.center_lat = center_lat
        self.center_lon = center_lon
        self.radius_m = radius_m

    async def ingest(self) -> dict[str, Any]:
        mirrors = [u.strip() for u in get_settings().overpass_urls.split(",") if u.strip()]
        query = (
            f"[out:json][timeout:20];("
            f'nwr["amenity"="hospital"](around:{self.radius_m},{self.center_lat},{self.center_lon});'
            f'nwr["emergency"="assembly_point"](around:{self.radius_m},{self.center_lat},{self.center_lon});'
            f'nwr["social_facility"="shelter"](around:{self.radius_m},{self.center_lat},{self.center_lon});'
            f");out center tags 80;"
        )
        data: dict[str, Any] | None = None
        last_err = "No Overpass mirrors configured"
        async with self.http_client(timeout=22.0) as client:
            for mirror in mirrors:
                try:
                    r = await client.post(mirror, data={"data": query})
                    if r.status_code == 200 and r.text.lstrip().startswith("{"):
                        data = r.json()
                        break
                    last_err = f"{mirror} returned HTTP {r.status_code}"
                except Exception as exc:
                    last_err = f"{mirror}: {type(exc).__name__}"

        if data is None:
            return {"records": 0, "status": "unavailable", "note": f"Overpass mirrors unreachable ({last_err})"}

        count = 0
        for el in data.get("elements") or []:
            tags = el.get("tags") or {}
            lat = el.get("lat") or (el.get("center") or {}).get("lat")
            lon = el.get("lon") or (el.get("center") or {}).get("lon")
            if lat is None or lon is None:
                continue
            ref = f"osm:{el.get('type')}/{el.get('id')}"
            name = tags.get("name")
            if tags.get("amenity") == "hospital":
                await db.execute(
                    """
                    INSERT INTO health_facilities (name, facility_type, latitude, longitude, emergency, source, source_reference, tags)
                    VALUES ($1, 'hospital', $2, $3, $4, 'osm_overpass', $5, $6)
                    ON CONFLICT (source, source_reference) DO UPDATE SET
                        name = EXCLUDED.name, emergency = EXCLUDED.emergency, tags = EXCLUDED.tags, fetched_at = now()
                    """,
                    name or "Unnamed Hospital (OSM)", float(lat), float(lon), tags.get("emergency"), ref, tags,
                )
                count += 1
            elif name:
                stype = "assembly_point" if tags.get("emergency") == "assembly_point" else "other"
                await db.execute(
                    """
                    INSERT INTO shelters (
                        name, latitude, longitude, address, shelter_type,
                        operational_status, structural_verification,
                        source, source_reference, verification_status, is_demo
                    ) VALUES ($1, $2, $3, $4, $5, 'unknown', 'unknown', 'osm_overpass', $6, 'unverified', FALSE)
                    ON CONFLICT (source, source_reference) DO NOTHING
                    """,
                    name[:300], float(lat), float(lon), tags.get("addr:full") or tags.get("addr:street"), stype, ref,
                )
                count += 1

        return {"records": count, "status": "ok"}


# Instant local fallback gazetteer for major Indian cities (never rate-limited on Vercel!)
INDIAN_CITY_GAZETTEER: list[tuple[str, str, float, float]] = [
    ("Bhubaneswar", "Bhubaneswar, Khordha, Odisha, India", 20.2706, 85.8294),
    ("Cuttack", "Cuttack, Odisha, India", 20.4625, 85.8830),
    ("Puri", "Puri, Odisha, India", 19.8135, 85.8312),
    ("Rourkela", "Rourkela, Sundargarh, Odisha, India", 22.2604, 84.8536),
    ("Sambalpur", "Sambalpur, Odisha, India", 21.4669, 83.9812),
    ("Berhampur", "Berhampur (Brahmapur), Ganjam, Odisha, India", 19.3150, 84.7941),
    ("Balasore", "Balasore, Odisha, India", 21.4934, 86.9135),
    ("Delhi", "New Delhi, Delhi, India", 28.6139, 77.2090),
    ("New Delhi", "New Delhi, Delhi, India", 28.6139, 77.2090),
    ("Mumbai", "Mumbai, Maharashtra, India", 19.0760, 72.8777),
    ("Bengaluru", "Bengaluru, Karnataka, India", 12.9716, 77.5946),
    ("Bangalore", "Bengaluru, Karnataka, India", 12.9716, 77.5946),
    ("Chennai", "Chennai, Tamil Nadu, India", 13.0827, 80.2707),
    ("Kolkata", "Kolkata, West Bengal, India", 22.5726, 88.3639),
    ("Hyderabad", "Hyderabad, Telangana, India", 17.3850, 78.4867),
    ("Pune", "Pune, Maharashtra, India", 18.5204, 73.8567),
    ("Ahmedabad", "Ahmedabad, Gujarat, India", 23.0225, 72.5714),
    ("Jaipur", "Jaipur, Rajasthan, India", 26.9124, 75.7873),
    ("Lucknow", "Lucknow, Uttar Pradesh, India", 26.8467, 80.9462),
    ("Varanasi", "Varanasi, Uttar Pradesh, India", 25.3176, 82.9739),
    ("Kanpur", "Kanpur, Uttar Pradesh, India", 26.4499, 80.3319),
    ("Patna", "Patna, Bihar, India", 25.5941, 85.1376),
    ("Bhopal", "Bhopal, Madhya Pradesh, India", 23.2599, 77.4126),
    ("Indore", "Indore, Madhya Pradesh, India", 22.7196, 75.8577),
    ("Surat", "Surat, Gujarat, India", 21.1702, 72.8311),
    ("Kochi", "Kochi, Kerala, India", 9.9312, 76.2673),
    ("Thiruvananthapuram", "Thiruvananthapuram, Kerala, India", 8.5241, 76.9366),
    ("Visakhapatnam", "Visakhapatnam, Andhra Pradesh, India", 17.6868, 83.2185),
    ("Vijayawada", "Vijayawada, Andhra Pradesh, India", 16.5062, 80.6480),
    ("Guwahati", "Guwahati, Assam, India", 26.1445, 91.7362),
    ("Chandigarh", "Chandigarh, India", 30.7333, 76.7794),
    ("Dehradun", "Dehradun, Uttarakhand, India", 30.3165, 78.0322),
    ("Shimla", "Shimla, Himachal Pradesh, India", 31.1048, 77.1734),
    ("Nagpur", "Nagpur, Maharashtra, India", 21.1458, 79.0882),
    ("Ranchi", "Ranchi, Jharkhand, India", 23.3441, 85.3096),
    ("Raipur", "Raipur, Chhattisgarh, India", 21.2514, 81.6296),
    ("Panaji", "Panaji, Goa, India", 15.4909, 73.8278),
    ("Goa", "Panaji, Goa, India", 15.4909, 73.8278),
    ("Srinagar", "Srinagar, Jammu and Kashmir, India", 34.0837, 74.7973),
    ("Jammu", "Jammu, Jammu and Kashmir, India", 32.7266, 74.8570),
    ("Amritsar", "Amritsar, Punjab, India", 31.6340, 74.8723),
    ("Noida", "Noida, Uttar Pradesh, India", 28.5355, 77.3910),
    ("Gurugram", "Gurugram, Haryana, India", 28.4595, 77.0266),
    ("Gurgaon", "Gurugram, Haryana, India", 28.4595, 77.0266),
    ("Coimbatore", "Coimbatore, Tamil Nadu, India", 11.0168, 76.9558),
    ("Madurai", "Madurai, Tamil Nadu, India", 9.9252, 78.1198),
    ("Mysuru", "Mysuru, Karnataka, India", 12.2958, 76.6394),
    ("Mangaluru", "Mangaluru, Karnataka, India", 12.9141, 74.8560),
    ("Siliguri", "Siliguri, West Bengal, India", 26.7271, 88.3953),
    ("Gangtok", "Gangtok, Sikkim, India", 27.3389, 88.6065),
    ("Shillong", "Shillong, Meghalaya, India", 25.5788, 91.8933),
    ("Agra", "Agra, Uttar Pradesh, India", 27.1767, 78.0081),
    ("Vadodara", "Vadodara, Gujarat, India", 22.3072, 73.1812),
    ("Rajkot", "Rajkot, Gujarat, India", 22.3039, 70.8022),
    ("Nashik", "Nashik, Maharashtra, India", 19.9975, 73.7898),
    ("Thane", "Thane, Maharashtra, India", 19.2183, 72.9781),
    ("Prayagraj", "Prayagraj, Uttar Pradesh, India", 25.4358, 81.8463),
    ("Jodhpur", "Jodhpur, Rajasthan, India", 26.2389, 73.0243),
    ("Udaipur", "Udaipur, Rajasthan, India", 24.5854, 73.7125),
]


async def geocode_place(query: str, limit: int = 5) -> list[dict[str, Any]]:
    """Forward geocode with instant Indian gazetteer + Photon + Nominatim fallback so search NEVER fails."""
    q = query.strip()
    if not q:
        return []
    q_low = q.lower()

    # 1. Instant local Indian city match (zero network latency, immune to Nominatim 429 rate-limits)
    local_hits = [
        {"display_name": disp, "name": name, "latitude": lat, "longitude": lon, "type": "city"}
        for name, disp, lat, lon in INDIAN_CITY_GAZETTEER
        if q_low in name.lower() or q_low in disp.lower()
    ]
    if local_hits:
        # Sort exact prefix matches first
        local_hits.sort(key=lambda x: (0 if x["name"].lower().startswith(q_low) else 1, len(x["name"])))
        return local_hits[:limit]

    s = get_settings()
    # 2. Try Photon (fast OSM geocoder with generous limits)
    try:
        async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=6.0) as client:
            r = await client.get("https://photon.komoot.io/api/", params={"q": q, "limit": limit})
            if r.status_code == 200:
                feats = r.json().get("features") or []
                out = []
                for f in feats:
                    coords = (f.get("geometry") or {}).get("coordinates") or []
                    props = f.get("properties") or {}
                    if len(coords) >= 2:
                        nm = props.get("name") or props.get("city") or q
                        parts = [p for p in [nm, props.get("city"), props.get("state"), props.get("country")] if p]
                        out.append({
                            "display_name": ", ".join(dict.fromkeys(parts)),
                            "name": nm,
                            "latitude": float(coords[1]),
                            "longitude": float(coords[0]),
                            "type": props.get("osm_value") or "place",
                        })
                if out:
                    return out
    except Exception:
        pass

    # 3. Fallback to Nominatim
    try:
        async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=8.0) as client:
            r = await client.get(
                f"{s.nominatim_url}/search",
                params={"q": q, "format": "json", "limit": limit, "addressdetails": 1},
            )
            r.raise_for_status()
            results = r.json()
        return [
            {
                "display_name": item.get("display_name"),
                "name": item.get("name") or item.get("display_name", "").split(",")[0],
                "latitude": float(item["lat"]),
                "longitude": float(item["lon"]),
                "type": item.get("type"),
            }
            for item in results
            if "lat" in item and "lon" in item
        ]
    except Exception:
        return []


async def _query_overpass_mirrors(query: str, timeout: float = 8.0) -> dict[str, Any] | None:
    """Query configured OpenStreetMap Overpass mirrors sequentially until one returns JSON."""
    s = get_settings()
    mirrors = [u.strip() for u in s.overpass_urls.split(",") if u.strip()]
    async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=timeout) as client:
        for mirror in mirrors:
            try:
                r = await client.post(mirror, data={"data": query})
                if r.status_code == 200 and r.text.lstrip().startswith("{"):
                    return r.json()
            except Exception:
                continue
    return None


async def discover_nearby_osm_hospitals(lat: float, lon: float, delta_deg: float = 0.20) -> int:
    """Discover comprehensive nearby hospitals, medical colleges, nursing homes & clinics
    using fast parallel Photon queries first, with Nominatim as fallback."""
    s = get_settings()
    found: list[tuple[float, str, str, float, float, str, dict[str, Any]]] = []
    seen: set[str] = set()

    async def _photon_q(client: httpx.AsyncClient, q: str) -> list[dict[str, Any]]:
        try:
            r = await client.get(
                "https://photon.komoot.io/api/",
                params={"q": q, "lat": f"{lat:.4f}", "lon": f"{lon:.4f}", "limit": 25},
            )
            if r.status_code == 200:
                return r.json().get("features") or []
        except Exception:
            pass
        return []

    queries = [
        ("hospital", "hospital"),
        ("medical college", "hospital"),
        ("multispeciality hospital", "hospital"),
        ("nursing home", "hospital"),
        ("clinic", "clinic"),
        ("health centre", "clinic"),
    ]
    try:
        async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=5.5) as client:
            batches = await asyncio.gather(*(_photon_q(client, q) for q, _ in queries))
        for (_, ftype), feats in zip(queries, batches):
            for f in feats:
                coords = (f.get("geometry") or {}).get("coordinates") or []
                props = f.get("properties") or {}
                if len(coords) < 2:
                    continue
                fln, flt = float(coords[0]), float(coords[1])
                if abs(flt - lat) > delta_deg or abs(fln - lon) > delta_deg:
                    continue
                name = (props.get("name") or "").strip()
                if not name:
                    continue
                ref = f"osm:{props.get('osm_type', 'N')}/{props.get('osm_id', name[:40])}"
                if ref in seen:
                    continue
                seen.add(ref)
                dist_sq = (flt - lat) ** 2 + (fln - lon) ** 2
                found.append((dist_sq, name[:250], ftype, flt, fln, ref, {"city": props.get("city")}))
    except Exception as exc:
        log.warning("Photon hospital discovery failed: %s", exc)

    if len(found) < 15:
        viewbox = f"{lon - delta_deg:.4f},{lat + delta_deg:.4f},{lon + delta_deg:.4f},{lat - delta_deg:.4f}"
        try:
            async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=5.5) as client:
                for q in ("hospital", "medical college", "clinic"):
                    r = await client.get(
                        f"{s.nominatim_url}/search",
                        params={"q": q, "format": "json", "limit": 25, "viewbox": viewbox, "bounded": 1},
                    )
                    if r.status_code != 200:
                        continue
                    for it in r.json():
                        if "lat" not in it or "lon" not in it:
                            continue
                        ref = f"osm:{it.get('osm_type', 'node')}/{it.get('osm_id', it.get('place_id'))}"
                        if ref in seen:
                            continue
                        seen.add(ref)
                        name = (it.get("name") or (it.get("display_name") or "").split(",")[0]).strip()
                        if not name:
                            continue
                        flt, fln = float(it["lat"]), float(it["lon"])
                        dist_sq = (flt - lat) ** 2 + (fln - lon) ** 2
                        found.append((dist_sq, name[:250], "hospital", flt, fln, ref, {"display_name": it.get("display_name")}))
        except Exception as exc:
            log.warning("Nominatim hospital fallback failed: %s", exc)

    if not found:
        return 0

    found.sort(key=lambda x: x[0])
    params = [
        (name, ftype, hlat, hlon, tags.get("emergency") or "yes", ref, tags)
        for _, name, ftype, hlat, hlon, ref, tags in found[:60]
    ]
    try:
        async with db.transaction() as conn:
            await conn.executemany(
                """
                INSERT INTO health_facilities (name, facility_type, latitude, longitude, emergency, source, source_reference, tags)
                VALUES ($1, $2, $3, $4, $5, 'osm_overpass', $6, $7)
                ON CONFLICT (source, source_reference) DO NOTHING
                """,
                params,
            )
        return len(params)
    except Exception:
        return 0


def _classify_potential_shelter(tags: dict[str, Any]) -> str:
    if tags.get("emergency") == "assembly_point":
        return "assembly_point"
    if tags.get("amenity") == "shelter" or tags.get("social_facility") == "shelter":
        return "relief_camp"
    if tags.get("leisure") in ("stadium", "sports_centre"):
        return "stadium"
    if tags.get("amenity") in ("community_centre", "townhall", "social_centre"):
        return "community_hall"
    if tags.get("amenity") in ("school", "college", "university"):
        return "school"
    return "multipurpose"


async def discover_nearby_osm_shelters(lat: float, lon: float, *, include_demo: bool = False, delta_deg: float = 0.14) -> int:
    """Discover real nearby potential emergency shelter buildings (community halls, stadiums,
    sports centres, colleges, schools, town halls, dharamshalas, assembly points) using fast
    parallel Photon queries (<1.2s), Nominatim fallback, and Overpass fallback, then batch-insert
    in a single transaction (~120ms).

    Every discovered record uses REAL existing OSM coordinates and is marked `unverified` (`is_demo=FALSE`)
    so users clearly distinguish real potential shelter buildings from verified emergency shelters.
    """
    s = get_settings()
    found: list[dict[str, Any]] = []
    seen_refs: set[str] = set()
    seen_names: set[str] = set()

    photon_queries = [
        ("community centre", "community_hall", 0),
        ("stadium", "stadium", 0),
        ("auditorium", "community_hall", 0),
        ("college", "school", 1),
        ("school", "school", 1),
        ("dharamshala", "community_hall", 0),
        ("town hall", "community_hall", 0),
        ("university", "school", 1),
    ]

    async def _photon_sh(client: httpx.AsyncClient, q: str) -> list[dict[str, Any]]:
        try:
            r = await client.get(
                "https://photon.komoot.io/api/",
                params={"q": q, "lat": f"{lat:.4f}", "lon": f"{lon:.4f}", "limit": 12},
            )
            if r.status_code == 200:
                return r.json().get("features") or []
        except Exception:
            pass
        return []

    # 1. Fast parallel Photon discovery across all 8 real potential-shelter categories
    try:
        async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=3.5) as client:
            batches = await asyncio.gather(*(_photon_sh(client, q) for q, _, _ in photon_queries))
        for (q, stype, prio), feats in zip(photon_queries, batches):
            for f in feats:
                coords = (f.get("geometry") or {}).get("coordinates") or []
                props = f.get("properties") or {}
                if len(coords) < 2:
                    continue
                fln, flt = float(coords[0]), float(coords[1])
                if abs(flt - lat) > delta_deg or abs(fln - lon) > delta_deg:
                    continue
                name = (props.get("name") or "").strip()
                if not name or name.lower() in seen_names:
                    continue
                ref = f"osm:{props.get('osm_type', 'N')}/{props.get('osm_id', name[:40])}"
                if ref in seen_refs:
                    continue
                seen_refs.add(ref)
                seen_names.add(name.lower())
                addr_parts = [props.get("street"), props.get("district"), props.get("city")]
                addr = ", ".join(p for p in addr_parts if p) or None
                found.append({
                    "name": name[:240],
                    "lat": flt,
                    "lon": fln,
                    "address": addr[:450] if addr else None,
                    "type": stype,
                    "ref": ref,
                    "priority": prio,
                })
    except Exception as exc:
        log.warning("Photon potential shelter discovery failed: %s", exc)

    # 2. Parallel Nominatim fallback if Photon returned fewer than 6 real buildings
    if len(found) < 6:
        viewbox = f"{lon - delta_deg:.4f},{lat + delta_deg:.4f},{lon + delta_deg:.4f},{lat - delta_deg:.4f}"
        nom_queries = [("community centre", "community_hall"), ("stadium", "stadium"), ("college", "school"), ("school", "school")]

        async def _nom_q(client: httpx.AsyncClient, q: str) -> list[dict[str, Any]]:
            try:
                r = await client.get(
                    f"{s.nominatim_url}/search",
                    params={"q": q, "format": "json", "limit": 8, "viewbox": viewbox, "bounded": 1},
                )
                if r.status_code == 200:
                    return r.json()
            except Exception:
                pass
            return []

        try:
            async with httpx.AsyncClient(headers={"User-Agent": s.http_user_agent}, timeout=3.5) as client:
                nom_batches = await asyncio.gather(*(_nom_q(client, q) for q, _ in nom_queries))
            for (_, stype), items in zip(nom_queries, nom_batches):
                for it in items:
                    if "lat" not in it or "lon" not in it:
                        continue
                    ref = f"osm:{it.get('osm_type', 'node')}/{it.get('osm_id', it.get('place_id'))}"
                    name = (it.get("name") or (it.get("display_name") or "").split(",")[0]).strip()
                    if not name or ref in seen_refs or name.lower() in seen_names:
                        continue
                    seen_refs.add(ref)
                    seen_names.add(name.lower())
                    found.append({
                        "name": name[:240],
                        "lat": float(it["lat"]),
                        "lon": float(it["lon"]),
                        "address": (it.get("display_name") or "")[:450],
                        "type": stype,
                        "ref": ref,
                        "priority": 0 if stype in ("community_hall", "stadium") else 1,
                    })
        except Exception as exc:
            log.warning("Nominatim shelter fallback failed: %s", exc)

    # 3. Overpass fallback if still fewer than 4 real buildings
    if len(found) < 4:
        ov_q = (
            f"[out:json][timeout:6];("
            f'nwr["amenity"~"community_centre|school|college|townhall"](around:8000,{lat:.4f},{lon:.4f});'
            f'nwr["leisure"~"stadium|sports_centre"](around:8000,{lat:.4f},{lon:.4f});'
            f");out center tags 20;"
        )
        ov_data = await _query_overpass_mirrors(ov_q, timeout=4.0)
        for el in (ov_data or {}).get("elements") or []:
            tags = el.get("tags") or {}
            name = (tags.get("name") or "").strip()
            elat = el.get("lat") or (el.get("center") or {}).get("lat")
            elon = el.get("lon") or (el.get("center") or {}).get("lon")
            if not name or elat is None or elon is None or name.lower() in seen_names:
                continue
            ref = f"osm:{el.get('type', 'node')}/{el.get('id')}"
            if ref in seen_refs:
                continue
            seen_refs.add(ref)
            seen_names.add(name.lower())
            found.append({
                "name": name[:240],
                "lat": float(elat),
                "lon": float(elon),
                "address": (tags.get("addr:full") or tags.get("addr:street") or "")[:450] or None,
                "type": _classify_potential_shelter(tags),
                "ref": ref,
                "priority": 0,
            })

    if not found:
        return 0

    # Prioritize genuinely close real public buildings so every city surfaces practical nearby shelters
    found.sort(key=lambda x: ((x["lat"] - lat) ** 2 + (x["lon"] - lon) ** 2, x["priority"]))
    selected = found[:18]

    params = [
        (item["name"], item["lat"], item["lon"], item["address"], item["type"], item["ref"])
        for item in selected
    ]
    try:
        async with db.transaction() as conn:
            await conn.executemany(
                """
                INSERT INTO shelters (
                    name, latitude, longitude, address, shelter_type,
                    operational_status, structural_verification,
                    source, source_reference, verification_status, is_demo
                ) VALUES (
                    $1, $2, $3, $4, $5, 'unknown', 'unknown',
                    'osm_overpass', $6, 'unverified', FALSE
                ) ON CONFLICT (source, source_reference) DO NOTHING
                """,
                params,
            )
        return len(params)
    except Exception:
        return 0
