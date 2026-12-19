"""Seed clearly labelled demonstration records and development accounts.

NEVER presents demonstration shelters as operational emergency shelters:
every seeded shelter has verification_status='demonstration', is_demo=TRUE,
and source='demonstration'. Official registers can be imported via
POST /api/admin/shelters/import (CSV/GeoJSON) and demo records can be
hidden via DEMO_MODE=false.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from app.core.config import get_settings
from app.core.security import hash_password
from app.database.db import connect_raw

NOW = datetime.now(timezone.utc)

DEMO_USERS = [
    ("Platform Administrator (Dev)", "admin@geoai.local", "AdminDemo123!", "admin"),
    ("Structural Verifier (Dev)", "verifier@geoai.local", "VerifierDemo123!", "verifier"),
    ("Field Operator (Dev)", "operator@geoai.local", "OperatorDemo123!", "field_operator"),
    ("Public User (Dev)", "citizen@geoai.local", "CitizenDemo123!", "public"),
]

# Coordinates in the Bhubaneswar–Puri coastal corridor (Odisha, India) for realistic
# testing with OSRM roads, Copernicus elevation, and Open-Meteo river discharge.
DEMO_SHELTERS = [
    {
        "ref": "demo-odisha-01",
        "name": "[DEMO] Unit-6 Multipurpose Cyclone & Flood Shelter",
        "lat": 20.2644,
        "lon": 85.8286,
        "address": "Unit-6, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "multipurpose",
        "cap": 600,
        "occ": 210,
        "occ_age_min": 20,
        "status": "open",
        "struct": "verified_safe",
        "medical": "staffed_clinic",
        "food": "adequate",
        "water": "adequate",
        "elec": "adequate",
        "san": "adequate",
        "access": "Ground-floor ramp, tactile paving, accessible washrooms.",
        "wheelchair": True,
        "elev": 42.0,
    },
    {
        "ref": "demo-odisha-02",
        "name": "[DEMO] Saheed Nagar Community Relief Centre",
        "lat": 20.2908,
        "lon": 85.8452,
        "address": "Saheed Nagar, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "community_hall",
        "cap": 350,
        "occ": 305,
        "occ_age_min": 35,
        "status": "limited",
        "struct": "verified_safe",
        "medical": "first_aid",
        "food": "limited",
        "water": "adequate",
        "elec": "adequate",
        "san": "limited",
        "access": "Step-free main hall; upstairs dormitory requires stairs.",
        "wheelchair": True,
        "elev": 38.0,
    },
    {
        "ref": "demo-odisha-03",
        "name": "[DEMO] Old Town Low-Lying School Shelter (Closed - Structural)",
        "lat": 20.2422,
        "lon": 85.8338,
        "address": "Old Town, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "school",
        "cap": 250,
        "occ": 0,
        "occ_age_min": 15,
        "status": "closed",
        "struct": "unsafe",
        "medical": "none",
        "food": "none",
        "water": "none",
        "elec": "none",
        "san": "none",
        "access": "Closed following structural damage report.",
        "wheelchair": False,
        "elev": 18.0,
    },
    {
        "ref": "demo-odisha-04",
        "name": "[DEMO] Patia Public Assembly Hall (Unverified)",
        "lat": 20.3533,
        "lon": 85.8266,
        "address": "Patia, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "assembly_point",
        "cap": None,
        "occ": None,
        "occ_age_min": None,
        "status": "unknown",
        "struct": "unknown",
        "medical": "unknown",
        "food": "unknown",
        "water": "unknown",
        "elec": "unknown",
        "san": "unknown",
        "access": None,
        "wheelchair": None,
        "elev": 46.0,
    },
    {
        "ref": "demo-odisha-05",
        "name": "[DEMO] Khandagiri High-Ground Relief Complex",
        "lat": 20.2569,
        "lon": 85.7792,
        "address": "Khandagiri, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "cyclone_shelter",
        "cap": 800,
        "occ": 180,
        "occ_age_min": 10,
        "status": "open",
        "struct": "verified_safe",
        "medical": "staffed_clinic",
        "food": "adequate",
        "water": "adequate",
        "elec": "adequate",
        "san": "adequate",
        "access": "Step-free entry, ambulance bay, backup generator.",
        "wheelchair": True,
        "elev": 62.0,
    },
    {
        "ref": "demo-odisha-06",
        "name": "[DEMO] Rasulgarh Transit Relief Camp (At Capacity)",
        "lat": 20.2952,
        "lon": 85.8622,
        "address": "Rasulgarh, Bhubaneswar, Odisha (Demonstration Record)",
        "type": "relief_camp",
        "cap": 300,
        "occ": 300,
        "occ_age_min": 12,
        "status": "full",
        "struct": "verified_safe",
        "medical": "first_aid",
        "food": "limited",
        "water": "limited",
        "elec": "adequate",
        "san": "limited",
        "access": "Flat access from NH-16 service road.",
        "wheelchair": True,
        "elev": 30.0,
    },
    {
        "ref": "demo-odisha-07",
        "name": "[DEMO] Puri Coastal Cyclone Shelter #4",
        "lat": 19.8135,
        "lon": 85.8312,
        "address": "Grand Road Corridor, Puri, Odisha (Demonstration Record)",
        "type": "cyclone_shelter",
        "cap": 500,
        "occ": 290,
        "occ_age_min": 420,  # stale occupancy (>6h) to demonstrate confidence drop
        "status": "open",
        "struct": "minor_damage",
        "medical": "first_aid",
        "food": "adequate",
        "water": "limited",
        "elec": "limited",
        "san": "limited",
        "access": "Elevated plinth; external ramp available.",
        "wheelchair": True,
        "elev": 11.0,
    },
    {
        "ref": "demo-odisha-08",
        "name": "[DEMO] Cuttack Riverfront Flood Shelter",
        "lat": 20.4625,
        "lon": 85.8830,
        "address": "Badambadi, Cuttack, Odisha (Demonstration Record)",
        "type": "flood_shelter",
        "cap": 450,
        "occ": 120,
        "occ_age_min": 25,
        "status": "open",
        "struct": "verified_safe",
        "medical": "first_aid",
        "food": "adequate",
        "water": "adequate",
        "elec": "adequate",
        "san": "adequate",
        "access": "Ground-level access near bus terminus.",
        "wheelchair": True,
        "elev": 26.0,
    },
]

DEMO_HOSPITALS = [
    ("AIIMS Bhubaneswar", "hospital", 20.2314, 85.7753, "yes", "demo-hosp-01"),
    ("Capital Hospital Bhubaneswar", "hospital", 20.2603, 85.8256, "yes", "demo-hosp-02"),
    ("Kalinga Hospital", "hospital", 20.3175, 85.8181, "yes", "demo-hosp-03"),
    ("District Headquarters Hospital Puri", "hospital", 19.8087, 85.8294, "yes", "demo-hosp-04"),
    ("SCB Medical College Hospital Cuttack", "hospital", 20.4718, 85.8895, "yes", "demo-hosp-05"),
]


async def seed() -> None:
    s = get_settings()
    conn = await connect_raw()
    try:
        if not s.is_production:
            for name, email, pw, role in DEMO_USERS:
                await conn.execute(
                    """
                    INSERT INTO users (name, email, authentication_id, password_hash, role)
                    VALUES ($1, $2, $3, $4, $5)
                    ON CONFLICT (email) DO NOTHING
                    """,
                    name,
                    email,
                    f"local:{email}",
                    hash_password(pw),
                    role,
                )

        admin_id = await conn.fetchval("SELECT user_id FROM users WHERE role = 'admin' ORDER BY user_id LIMIT 1")

        for sh in DEMO_SHELTERS:
            occ_ts = NOW - timedelta(minutes=sh["occ_age_min"]) if sh["occ_age_min"] is not None else None
            fac_ts = occ_ts
            ver_ts = NOW - timedelta(days=5) if sh["struct"] in ("verified_safe", "minor_damage", "unsafe") else None
            await conn.execute(
                """
                INSERT INTO shelters (
                    name, latitude, longitude, address, shelter_type,
                    total_capacity, current_occupancy, occupancy_updated_at,
                    operational_status, structural_verification,
                    medical_facilities, food_availability, water_availability,
                    electricity_availability, sanitation, facilities_updated_at,
                    accessibility_information, wheelchair_accessible,
                    elevation_m, elevation_source,
                    source, source_reference, verification_status, is_demo,
                    last_verified_at, verified_by
                ) VALUES (
                    $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26
                )
                ON CONFLICT (source, source_reference) DO NOTHING
                """,
                sh["name"], sh["lat"], sh["lon"], sh["address"], sh["type"],
                sh["cap"], sh["occ"], occ_ts,
                sh["status"], sh["struct"],
                sh["medical"], sh["food"], sh["water"], sh["elec"], sh["san"], fac_ts,
                sh["access"], sh["wheelchair"],
                sh["elev"], "openmeteo_elevation",
                "demonstration", sh["ref"], "demonstration", True,
                ver_ts, admin_id,
            )

        for name, ftype, lat, lon, emerg, ref in DEMO_HOSPITALS:
            await conn.execute(
                """
                INSERT INTO health_facilities (name, facility_type, latitude, longitude, emergency, source, source_reference, tags)
                VALUES ($1, $2, $3, $4, $5, 'demonstration', $6, $7)
                ON CONFLICT (source, source_reference) DO NOTHING
                """,
                name, ftype, lat, lon, emerg, ref, {"demo": True},
            )

        # One clearly-labelled simulated road closure on a minor Old Town approach road
        # so hazard-intersection logic can be demonstrated on demand.
        existing_sim_road = await conn.fetchval(
            "SELECT road_id FROM road_conditions WHERE source = 'demonstration' AND is_simulated = TRUE LIMIT 1"
        )
        if not existing_sim_road:
            await conn.execute(
                """
                INSERT INTO road_conditions (
                    geometry, road_name, accessibility_status, hazard_type, description,
                    source, is_official, is_simulated, reported_by, expires_at
                ) VALUES (
                    ST_GeogFromText('SRID=4326;LINESTRING(85.8305 20.2465, 85.8335 20.2440, 85.8360 20.2425)'),
                    '[SIMULATED] Lingaraj Temple Approach Rd',
                    'closed', 'flooding',
                    'SIMULATED demonstration road closure for testing hazard-aware route checks.',
                    'demonstration', FALSE, TRUE, $1, $2
                )
                """,
                admin_id,
                NOW + timedelta(days=30),
            )

        print("Seed completed: dev accounts + clearly labelled demonstration shelters.")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(seed())
