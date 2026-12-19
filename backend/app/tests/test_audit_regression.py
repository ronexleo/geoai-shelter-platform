"""Comprehensive Audit Regression Suite (Phases 3, 4, 5, 6, 10).

Tests real PostgreSQL/PostGIS CRUD (Create -> Read -> Update -> Concurrency 409 -> Delete),
simulated DB failure (503), Scenarios A-E, AI reflection of live DB changes,
predictive overcrowding, and 6-resource shortage estimation.
All test records are isolated and deleted in cleanup.
"""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, patch

import asyncpg
import pytest
from fastapi.testclient import TestClient

os.environ["INGESTION_SCHEDULER_ENABLED"] = "false"

from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _admin_headers(client: TestClient) -> dict[str, str]:
    r = client.post("/api/auth/login", json={"email": "admin@geoai.local", "password": "AdminDemo123!"})
    assert r.status_code == 200
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_db_crud_concurrency_ai_reflection_and_cleanup(client: TestClient):
    headers = _admin_headers(client)
    created_id = None
    try:
        # TEST 1: CREATE
        r_create = client.post(
            "/api/admin/shelters",
            headers=headers,
            json={
                "name": "[AUDIT-TEST] Isolated Verification Shelter",
                "latitude": 20.2755,
                "longitude": 85.8355,
                "total_capacity": 200,
                "current_occupancy": 40,
                "shelter_type": "multipurpose",
                "operational_status": "open",
                "structural_verification": "verified_safe",
                "medical_facilities": "staffed_clinic",
                "food_availability": "adequate",
                "water_availability": "adequate",
                "electricity_availability": "adequate",
                "sanitation": "adequate",
                "wheelchair_accessible": True,
                "verification_status": "demonstration",
            },
        )
        assert r_create.status_code == 201
        created_id = r_create.json()["shelter_id"]

        # TEST 2: READ + Forecast & 6-Resource Shortage check
        r_read = client.get(f"/api/shelters/{created_id}")
        assert r_read.status_code == 200
        sh = r_read.json()
        assert sh["name"] == "[AUDIT-TEST] Isolated Verification Shelter"
        assert sh["current_occupancy"] == 40
        assert sh["occupancy_forecast"]["is_simulated_forecast"] is True
        assert sh["occupancy_forecast"]["status"] == "ok"
        assert len(sh["resource_shortages"]) == 6
        blankets = next(x for x in sh["resource_shortages"] if "Blanket" in x["resource"])
        assert blankets["shortage_risk"] == "insufficient_data"

        # TEST 3: UPDATE + AI Risk Report reflects live occupancy change
        r_upd = client.post(
            f"/api/admin/shelters/{created_id}/update",
            headers=headers,
            json={
                "current_occupancy": 185,
                "water_availability": "limited",
                "medical_facilities": "none",
                "note": "Audit update test",
            },
        )
        assert r_upd.status_code == 200
        sh2 = client.get(f"/api/shelters/{created_id}").json()
        assert sh2["current_occupancy"] == 185
        assert sh2["water_availability"] == "limited"
        assert sh2["medical_facilities"] == "none"

        # Phase 6: Risk report reflects updated occupancy (185/200) and medical shortage
        rr = client.get(f"/api/shelters/{created_id}/risk-report").json()
        assert any("185 / 200" in item["text"] for item in rr["verified_information"])
        assert any("Medical" in s for s in rr["facility_shortages"])

        # Phase 4: Optimistic concurrency guard rejects stale expected_updated_at with 409 Conflict
        stale_ts = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat()
        r_conflict = client.post(
            f"/api/admin/shelters/{created_id}/update",
            headers=headers,
            json={"current_occupancy": 50, "expected_updated_at": stale_ts},
        )
        assert r_conflict.status_code == 409

        # TEST 4: DELETE + Verify gone (404)
        r_del = client.delete(f"/api/admin/shelters/{created_id}", headers=headers)
        assert r_del.status_code == 200
        assert r_del.json()["deleted"] is True
        assert client.get(f"/api/shelters/{created_id}").status_code == 404
        created_id = None
    finally:
        if created_id is not None:
            client.delete(f"/api/admin/shelters/{created_id}", headers=headers)


def test_db_failure_returns_503_not_silent_empty(client: TestClient):
    """Phase 3 Test 6: Simulated DB connection error must return HTTP 503 with explicit error JSON."""
    with patch("app.database.db.fetch", new=AsyncMock(side_effect=asyncpg.PostgresConnectionError("simulated outage"))):
        r = client.get("/api/shelters/nearby", params={"lat": 20.27, "lon": 85.83})
        assert r.status_code == 503
        assert "Database temporarily unavailable" in r.json()["detail"]


def test_scenarios_d_and_e_wheelchair_and_medical_matching():
    """Phase 5 Scenarios D & E: Wheelchair and medical needs drive shelter selection."""
    from app.recommendation.engine import evaluate_shelter
    from app.recommendation.redistribution import FamilyGroupProfile, apply_redistribution_ranking
    from app.schemas.api import ShelterSummary

    now = datetime.now(timezone.utc)
    base = {
        "latitude": 20.26, "longitude": 85.82, "shelter_type": "multipurpose",
        "total_capacity": 300, "current_occupancy": 100, "occupancy_updated_at": now,
        "operational_status": "open", "structural_verification": "verified_safe",
        "food_availability": "adequate", "water_availability": "adequate",
        "electricity_availability": "adequate", "sanitation": "adequate",
        "source": "demonstration", "verification_status": "demonstration", "is_demo": True,
    }
    a_raw = {**base, "shelter_id": 901, "name": "Closer Non-Accessible No-Med", "wheelchair_accessible": False, "medical_facilities": "none"}
    b_raw = {**base, "shelter_id": 902, "name": "Accessible Clinic Shelter", "wheelchair_accessible": True, "medical_facilities": "staffed_clinic"}

    sh_a = ShelterSummary(**{k: v for k, v in a_raw.items() if k in ShelterSummary.model_fields}, distance_m=900.0, score=evaluate_shelter(a_raw, now=now))
    sh_b = ShelterSummary(**{k: v for k, v in b_raw.items() if k in ShelterSummary.model_fields}, distance_m=2200.0, score=evaluate_shelter(b_raw, now=now))

    # Scenario D: Family requiring wheelchair accessibility
    best_d, _, _ = apply_redistribution_ranking([sh_a, sh_b], FamilyGroupProfile(adults=2, disabilities=1))
    assert best_d is not None and best_d.shelter_id == 902

    # Scenario E: User requiring medical assistance
    best_e, _, _ = apply_redistribution_ranking([sh_a, sh_b], FamilyGroupProfile(adults=1, elderly=1, needs_medical=True))
    assert best_e is not None and best_e.shelter_id == 902
