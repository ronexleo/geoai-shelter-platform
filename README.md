# GeoAI Shelter Platform

Live platform: https://geoai-shelter-platform.vercel.app/

GeoAI Shelter is a complete, map-first disaster-response platform that connects people with the right shelter at the right time. It combines live geospatial intelligence, shelter capacity, family needs, route conditions, emergency communication, and an operations dashboard into one clear experience for communities and response teams.

The platform is built around one goal: make evacuation decisions faster, safer, and easier to understand.

## Why GeoAI Shelter

- Discover nearby shelters, hospitals, emergency alerts, blocked roads, and active hazard zones on an interactive map.
- Get personalized shelter recommendations based on distance, available capacity, operational status, facilities, supplies, accessibility, and household needs.
- Plan routes with hazard-aware road checks, route cautions, alternatives, and turn-by-turn guidance.
- Support families with profiles for children, elderly people, disabilities, medical needs, and pets.
- Stay connected through SOS broadcasts, “I’m Safe” updates, family reunification tools, emergency helplines, and reservations.
- Give administrators a live command centre for shelters, alerts, road closures, reports, reservations, supply inventories, data freshness, simulations, and audit history.
- Keep the public map and response dashboard synchronized as conditions change.
- Continue presenting previously loaded emergency information through installable PWA and weak-connectivity support.

## Core experience

### For residents

1. Set a location using GPS, search, or map selection.
2. View the most suitable nearby shelter with capacity, facilities, supplies, distance, route, and safety information.
3. Compare alternatives and check route conditions before leaving.
4. Pre-register arrival, share an SOS, notify loved ones, or broadcast that you are safe.

### For response teams

1. Manage shelters and operational updates from one dashboard.
2. Publish or verify hazards, closures, and community reports.
3. Track reservations, incoming evacuees, SOS alerts, supplies, and shelter status.
4. Run clearly labelled disaster simulations to demonstrate live recalculation, redistribution, and map synchronization.

## Intelligence and technology

GeoAI Shelter combines:

- PostGIS spatial queries for hazards, shelters, roads, and route intersections.
- A configurable suitability engine covering disaster exposure, structural safety, route access, capacity, medical support, supplies, and accessibility.
- Hazard-aware OSRM routing with route alternatives and closure checks.
- Data ingestion from NDMA SACHET, GDACS, USGS, Open-Meteo/GloFAS, OpenStreetMap, OSRM, Nominatim, and official shelter imports.
- React, TypeScript, Vite, MapLibre GL JS, FastAPI, PostgreSQL/PostGIS, WebSockets, and an installable PWA.
- Role-based administration, JWT authentication, audit history, shelter imports, and real-time update broadcasts.

## Product highlights

### Personalized recommendations

Recommendations adapt to location, household size, family composition, medical needs, accessibility requirements, pets, supplies, shelter capacity, hazards, and route conditions. Safety overrides prevent closed, unsafe, full, or inaccessible shelters from being recommended.

### Live disaster map

The map brings together shelters, hospitals, alerts, flood and hazard overlays, road closures, congestion indicators, shelter capacity, supply status, and the recommended evacuation route in one focused view.

### Emergency assistant

The assistant provides concise guidance for safest shelters, route and hazard checks, medical and supply needs, family requirements, active alerts, emergency helplines, and SOS actions using the information available in the platform.

### Operations dashboard

Administrators can manage shelters, import official CSV/GeoJSON registers, review field reports, acknowledge SOS alerts, track reservations, update road conditions, monitor sources, inspect audit history, and run a complete crisis simulation from one workspace.

### Offline-ready PWA

The application is installable and designed for resilient access to previously loaded shelter and emergency information during weak connectivity. It refreshes live information automatically when the connection returns.

## Repository structure

```text
Disaster/
├── backend/
│   ├── app/
│   │   ├── ai/               # Emergency assistant and response logic
│   │   ├── api/              # Public, authentication, and admin APIs
│   │   ├── core/             # Configuration, security, and audit logging
│   │   ├── data_ingestion/   # Disaster, weather, map, and shelter sources
│   │   ├── database/         # PostgreSQL/PostGIS migrations and seed data
│   │   ├── geospatial/       # Spatial hazard and route queries
│   │   ├── realtime/         # WebSocket update hub
│   │   ├── recommendation/   # Suitability and confidence engine
│   │   ├── routing/          # Hazard-aware routing
│   │   ├── schemas/          # Pydantic API models
│   │   ├── services/         # Imports and file services
│   │   └── tests/            # Automated tests
│   └── requirements.txt
├── frontend/                 # React + TypeScript + Vite application
├── docs/                     # Deployment documentation
└── Dockerfile                # Container deployment
```

## Local development

### Backend

```powershell
cd backend
.venv\Scripts\python.exe -m app.database.migrate
.venv\Scripts\python.exe -m app.database.seed
.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000
```

### Frontend

```powershell
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

### Automated tests

```powershell
cd backend
.venv\Scripts\python.exe -m pytest app/tests/ -v
```

## Built for real-world impact

GeoAI Shelter turns fragmented emergency information into a coordinated response system: a resident gets a clear next action, while response teams gain the live operational picture needed to keep shelters, routes, and communities moving safely.
