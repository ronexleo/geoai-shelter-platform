# GeoAI Shelter Platform

Live website: https://geoai-shelter-platform.vercel.app/

GeoAI Shelter is a map-first disaster-response platform that helps people find nearby shelters, understand available space and facilities, check hazards along a route, and share emergency status. It also gives response teams an operational view of shelters, alerts, reports, reservations, and changing disaster conditions.

> **Important Safety & Validation Notice**
> - Demonstration shelters seeded in this repository are explicitly marked `DEMONSTRATION` (`is_demo = true`, `verification_status = 'demonstration'`) and are **not operational emergency shelters**.
> - The platform's transparent safety score uses initial configurable weights and is **not operationally validated** or a guarantee of safety.
> - Calculated road routes are post-checked against recorded hazards but are **not verified safe evacuation routes**. Always follow NDMA/SDMA and local emergency authorities.

---

## Architecture

```
Disaster/
├── backend/
│   ├── app/
│   │   ├── ai/               # Server-side Gemini (google-genai) + deterministic fallback
│   │   ├── api/              # Public REST, Auth (JWT/Firebase), RBAC Admin routes
│   │   ├── core/             # Settings, JWT/RBAC security, immutable audit logging
│   │   ├── data_ingestion/   # NDMA SACHET CAP, IMD, GDACS, USGS, Open-Meteo/GloFAS, OSM
│   │   ├── database/         # asyncpg pool, SQL migrations (PostGIS), dev seed
│   │   ├── geospatial/       # PostGIS spatial hazard & route intersection queries
│   │   ├── realtime/         # WebSocket broadcast hub (/ws/updates)
│   │   ├── recommendation/   # DSSI suitability + separate confidence engine & config
│   │   ├── routing/          # Hazard-aware OSRM routing with alternative selection
│   │   ├── schemas/          # Pydantic request/response models
│   │   ├── services/         # CSV/GeoJSON shelter importer & file storage (local/GCS)
│   │   └── tests/            # Unit tests (safety overrides, 6 scenarios) + API integration
│   ├── .env.example
│   └── requirements.txt
├── frontend/                 # React + TypeScript + Vite + MapLibre GL JS (GIS light UI)
├── docs/
│   └── GOOGLE_CLOUD_DEPLOYMENT.md
└── Dockerfile                # Single-container Cloud Run build
```

## What the platform does

- Finds nearby shelters and hospitals from a chosen location.
- Recommends shelters using capacity, operational status, structural information, medical support, supplies, accessibility, family needs, nearby hazards, and route conditions.
- Supports household needs including elderly people, children, disabilities, medical requirements, and pets.
- Shows flooded roads, blocked roads, hazard zones, alerts, stale-data warnings, and route cautions.
- Lets a resident reserve space, check in, cancel a reservation with a private token, submit a hazard report, send an SOS, and share an “I'm Safe” update.
- Includes family reunification records, emergency contacts, mesh/offline message queues, route-intent tracking, supply inventory, and shelter updates.
- Provides an administrator workspace for shelter management, inspections, reports, reservations, SOS acknowledgement, imports, simulations, audit history, and data-source freshness.
- Keeps the public map synchronized with administrator changes through API updates and WebSocket broadcasts.
- Includes an installable PWA with cached app resources, previously loaded shelter information, saved emergency information, and reconnection-based refresh behavior when connectivity returns.

### Offline and weak-connectivity behavior

When the app is installed as a PWA, previously loaded shelter information and saved emergency information can remain available when the network or cell tower is unavailable. New hazard feeds, fresh route calculations, server-side SOS delivery, reservations, and administrator changes require connectivity and are refreshed after reconnection.

The offline mode is designed to preserve useful information during a connection loss; it does not make live emergency services work without a network.

---

## Verified Data Sources & Provenance

Every provider is tracked in the `data_sources` and `ingestion_runs` tables with live status, timestamps, and attribution:

| Source | Status | Data Nature | Notes |
|---|---|---|---|
| **NDMA SACHET CAP** | Live (`ok`) | Near-real-time official | Official Indian CAP 1.2 alerts + polygons from IMD regional centres, CWC, INCOIS, and SDMAs. |
| **IMD Direct JSON API** | IP-restricted (`restricted`) | Near-real-time official | Requires IP whitelisting with IMD; IMD warnings are still ingested via NDMA SACHET CAP. |
| **GDACS** | Live (`ok`) | Near-real-time institutional | Global cyclone, flood, and earthquake alerts (EC-JRC / UN OCHA). |
| **USGS Earthquakes** | Live (`ok`) | Live institutional | Real-time earthquake epicentres & magnitudes. |
| **Copernicus EMS GloFAS WMS** | Live (`ok`) | Model forecast / hazard | Toggleable raster flood hazard overlay (`FloodHazard100y`) on MapLibre. |
| **Open-Meteo Flood & DEM** | Live (`ok`) | Model forecast / static | GloFAS v4 river discharge ratios & Copernicus DEM GLO-90 elevation (labelled as model data). |
| **OpenStreetMap / OSRM / Nominatim** | Live (`ok`) | Community static | Road routing, geocoding, and community-mapped hospitals/shelters (Overpass falls back gracefully if mirrors time out). |
| **Shelter Register** | Demonstration + Official Import | Manual / Official CSV/GeoJSON | Seeded demo records are clearly labelled. Upload official CSV/GeoJSON registers in the Admin Dashboard and set `DEMO_MODE=false`. |

---

## Transparent safety score

Configurable weights in `backend/app/recommendation/dssi_config.json`:
- Disaster exposure: **30%**
- Structural safety verification: **20%**
- Route accessibility: **20%**
- Occupancy & capacity: **15%**
- Medical facilities: **10%**
- Essential supplies: **5%**

**Critical safety overrides** (never overridden by weighted scores):
- Officially closed or unsafe shelter → `ineligible` (`red`)
- Confirmed structural danger (`unsafe`) → `ineligible` (`red`)
- Active official evacuation order or extreme intersecting hazard → `ineligible` (`red`)
- Capacity reached (`full` or `occupancy >= capacity`) → `ineligible` (`red`)
- Confirmed inaccessible route (`blocked_by_hazard`) → `ineligible` for route recommendation (`red`)
- Unknown operational status and structural verification → `unverified` (`grey`)

**Separate Confidence Score (0–100)**: Penalizes unverified/OSM-only records, demonstration records, missing attributes, stale occupancy (>6h), and stale/unavailable disaster feeds.

---

## Local Development

### 1. Backend
```powershell
cd backend
# Copy .env.example to .env if not already configured (already configured for Supabase PostGIS in this workspace)
.venv\Scripts\python.exe -m app.database.migrate
.venv\Scripts\python.exe -m app.database.seed
.venv\Scripts\python.exe -m app.data_ingestion.manager
.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### 2. Frontend
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. (Or visit `http://127.0.0.1:8000` directly when `frontend/dist` is built.)

### 3. Run Automated Tests
```powershell
cd backend
.venv\Scripts\python.exe -m pytest app/tests/ -v
```

### Local accounts

The seed script can create local development accounts for testing. Credentials are intentionally not published in this repository. Set local values privately and never reuse them in production.

---

## Optional AI assistant configuration

The backend works out-of-the-box with a deterministic, database-grounded fallback. To enable **Gemini (`gemini-4-hydrogen`)** for natural-language risk narratives and the emergency assistant:
1. Create an API key in [Google AI Studio](https://aistudio.google.com/).
2. Add `GEMINI_API_KEY=your_key_here` to `backend/.env` (never expose it in `frontend/`).
3. Restart the backend server.

See [docs/GOOGLE_CLOUD_DEPLOYMENT.md](docs/GOOGLE_CLOUD_DEPLOYMENT.md) for Google AI Pro credit instructions and Cloud Run / Cloud SQL deployment.
