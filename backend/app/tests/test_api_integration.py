"""Integration tests against the real FastAPI app, PostGIS database, and OSRM routing."""
from __future__ import annotations

import os
import pytest
from fastapi.testclient import TestClient

os.environ["INGESTION_SCHEDULER_ENABLED"] = "false"

from app.main import app


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health_endpoint(client: TestClient):
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["database"]["connected"] is True
    assert body["database"]["postgis_version"] is not None
    assert len(body["sources"]) >= 10


def test_nearby_shelters_and_recommendations(client: TestClient):
    r = client.get("/api/recommendations", params={"lat": 20.27, "lon": 85.83, "radius_km": 60})
    assert r.status_code == 200
    data = r.json()
    assert len(data["shelters"]) >= 5
    rec = data["recommended_shelter"]
    assert rec is not None
    assert rec["is_recommended"] is True
    assert rec["score"]["eligibility_status"] in ("eligible", "eligible_with_caution")
    # Ensure closed/unsafe shelter is never recommended
    for s in data["shelters"]:
        if s["operational_status"] == "closed":
            assert s["is_recommended"] is False
            assert s["score"]["eligibility_status"] == "ineligible"
            assert s["score"]["marker_color"] == "red"


def test_route_and_risk_report(client: TestClient):
    recs = client.get("/api/shelters/nearby", params={"lat": 20.27, "lon": 85.83, "radius_km": 60}).json()
    sid = recs[0]["shelter_id"]

    rt = client.get(f"/api/shelters/{sid}/route", params={"origin_lat": 20.27, "origin_lon": 85.83})
    assert rt.status_code == 200
    rbody = rt.json()
    assert rbody["shelter_id"] == sid
    assert rbody["route_status"] in (
        "unverified_clear_of_known_hazards", "caution_hazards_nearby", "blocked_by_hazard", "unavailable"
    )
    assert "NOT a verified safe evacuation route" in rbody["disclaimer"]

    rr = client.get(f"/api/shelters/{sid}/risk-report", params={"origin_lat": 20.27, "origin_lon": 85.83})
    assert rr.status_code == 200
    rr_body = rr.json()
    assert rr_body["shelter_id"] == sid
    assert "suitability_score" in rr_body
    assert "confidence_score" in rr_body
    assert "missing_information" in rr_body


def test_disasters_and_roads(client: TestClient):
    d = client.get("/api/disasters/nearby")
    assert d.status_code == 200
    assert isinstance(d.json(), list)

    rd = client.get("/api/roads/conditions")
    assert rd.status_code == 200
    assert isinstance(rd.json(), list)


def test_ai_assistant_in_scope_and_out_of_scope(client: TestClient):
    # In-scope route query must return real route details
    r_route = client.post("/api/ai/assistant", json={
        "message": "What is the shortest route to the recommended shelter?",
        "latitude": 20.27,
        "longitude": 85.83,
    })
    assert r_route.status_code == 200
    body = r_route.json()
    assert "km" in body["answer"].lower() or "route" in body["answer"].lower()

    # Out-of-scope query must be politely refused
    r_off = client.post("/api/ai/assistant", json={
        "message": "Tell me a joke about cricket",
        "latitude": 20.27,
        "longitude": 85.83,
    })
    assert r_off.status_code == 200
    assert "cannot answer" in r_off.json()["answer"].lower()


def test_location_change_discovers_local_shelters_and_hospitals(client: TestClient):
    # Switch to New Delhi — must return local Delhi shelters (<60 km), not distant Bhubaneswar shelters
    r = client.get("/api/recommendations", params={"lat": 28.6139, "lon": 77.2090, "radius_km": 60})
    assert r.status_code == 200
    data = r.json()
    assert len(data["shelters"]) >= 1
    for s in data["shelters"]:
        assert s["distance_m"] is not None and s["distance_m"] <= 60000

    hosp = client.get("/api/hospitals/nearby", params={"lat": 28.6139, "lon": 77.2090, "radius_km": 50})
    assert hosp.status_code == 200
    assert len(hosp.json()) >= 1


def test_auth_and_rbac_enforcement(client: TestClient):
    # Unauthenticated request to admin endpoint must fail with 401
    r_unauth = client.get("/api/admin/audit-log")
    assert r_unauth.status_code == 401

    # Public user must get 403 on admin endpoint
    pub_login = client.post("/api/auth/login", json={"email": "citizen@geoai.local", "password": "CitizenDemo123!"})
    assert pub_login.status_code == 200
    pub_token = pub_login.json()["access_token"]
    r_forbid = client.get("/api/admin/audit-log", headers={"Authorization": f"Bearer {pub_token}"})
    assert r_forbid.status_code == 403

    # Admin user can access audit log
    adm_login = client.post("/api/auth/login", json={"email": "admin@geoai.local", "password": "AdminDemo123!"})
    assert adm_login.status_code == 200
    adm_token = adm_login.json()["access_token"]
    r_ok = client.get("/api/admin/audit-log", headers={"Authorization": f"Bearer {adm_token}"})
    assert r_ok.status_code == 200


def test_shelter_reservation_admin_sync_and_cancel(client: TestClient):
    recs = client.get("/api/shelters/nearby", params={"lat": 20.27, "lon": 85.83, "radius_km": 60}).json()
    open_sh = next(s for s in recs if s["operational_status"] == "open" and s["total_capacity"])
    sid = open_sh["shelter_id"]
    occ_before = open_sh["current_occupancy"]

    # 1. Visitor reserves space ("I'm coming")
    r_create = client.post(f"/api/shelters/{sid}/reservations", json={
        "user_name": "Test Visitor",
        "contact_id": "+91-9999900001",
        "party_size": 2,
        "special_needs": "Wheelchair ramp",
        "origin_lat": 20.27,
        "origin_lon": 85.83,
    })
    assert r_create.status_code == 201
    res_body = r_create.json()
    code = res_body["booking_code"]
    assert res_body["status"] == "coming"
    assert res_body["shelter_contact_phone"] is not None

    # 2. Occupancy incremented & Admin sees the incoming visitor
    sh_after = client.get(f"/api/shelters/{sid}").json()
    assert sh_after["current_occupancy"] == occ_before + 2

    adm_token = client.post("/api/auth/login", json={"email": "admin@geoai.local", "password": "AdminDemo123!"}).json()["access_token"]
    adm_list = client.get("/api/admin/reservations", headers={"Authorization": f"Bearer {adm_token}"}).json()
    assert any(x["booking_code"] == code and x["status"] == "coming" for x in adm_list)

    # 3. Visitor cancels reservation -> occupancy restored & Admin sees cancelled
    r_cancel = client.post(f"/api/reservations/{code}/cancel", json={"reason": "Found closer shelter"})
    assert r_cancel.status_code == 200
    assert r_cancel.json()["status"] == "cancelled"

    sh_restored = client.get(f"/api/shelters/{sid}").json()
    assert sh_restored["current_occupancy"] == occ_before
