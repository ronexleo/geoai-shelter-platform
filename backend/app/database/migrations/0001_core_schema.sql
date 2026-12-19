-- 0001_core_schema.sql
-- Core relational + geospatial schema for the GeoAI shelter platform.
-- Target: PostgreSQL 15+ with PostGIS 3.x (Supabase, Cloud SQL for PostgreSQL, or self-hosted).
-- All objects live in the schema selected by the connection search_path (default: geoai).

CREATE TABLE IF NOT EXISTS users (
    user_id            BIGSERIAL PRIMARY KEY,
    name               TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
    email              TEXT NOT NULL UNIQUE CHECK (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
    authentication_id  TEXT UNIQUE,            -- Firebase UID or 'local:<id>'
    password_hash      TEXT,                   -- only for local accounts; NULL for Firebase users
    role               TEXT NOT NULL DEFAULT 'public'
                       CHECK (role IN ('public', 'field_operator', 'verifier', 'admin')),
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Registry of every external data provider, with verified capabilities and live health.
CREATE TABLE IF NOT EXISTS data_sources (
    source_key         TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    organisation       TEXT NOT NULL,
    homepage           TEXT NOT NULL,
    endpoint           TEXT,
    auth_required      TEXT NOT NULL,          -- 'none' | 'api_key' | 'ip_whitelist' | 'account'
    data_nature        TEXT NOT NULL,          -- 'live' | 'near_real_time' | 'forecast' | 'historical' | 'static' | 'manual'
    reliability_tier   TEXT NOT NULL CHECK (reliability_tier IN ('official', 'institutional', 'community', 'model', 'demonstration', 'manual')),
    usage_notes        TEXT,
    licence            TEXT,
    status             TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('ok', 'degraded', 'unavailable', 'restricted', 'disabled', 'unknown')),
    last_attempt_at    TIMESTAMPTZ,
    last_success_at    TIMESTAMPTZ,
    last_error         TEXT,
    records_last_run   INTEGER
);

CREATE TABLE IF NOT EXISTS shelters (
    shelter_id                 BIGSERIAL PRIMARY KEY,
    name                       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 300),
    latitude                   DOUBLE PRECISION NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    longitude                  DOUBLE PRECISION NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    geom                       geography(Point, 4326) GENERATED ALWAYS AS
                               (ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography) STORED,
    address                    TEXT,
    shelter_type               TEXT NOT NULL DEFAULT 'unknown'
                               CHECK (shelter_type IN ('cyclone_shelter', 'flood_shelter', 'multipurpose', 'school',
                                                       'community_hall', 'relief_camp', 'assembly_point', 'hospital_annex',
                                                       'religious_building', 'stadium', 'other', 'unknown')),
    total_capacity             INTEGER CHECK (total_capacity IS NULL OR total_capacity >= 0),
    current_occupancy          INTEGER CHECK (current_occupancy IS NULL OR current_occupancy >= 0),
    occupancy_updated_at       TIMESTAMPTZ,
    operational_status         TEXT NOT NULL DEFAULT 'unknown'
                               CHECK (operational_status IN ('open', 'limited', 'full', 'closed', 'unsafe', 'standby', 'unknown')),
    structural_verification    TEXT NOT NULL DEFAULT 'unknown'
                               CHECK (structural_verification IN ('verified_safe', 'minor_damage', 'unsafe', 'pending', 'unknown')),
    medical_facilities         TEXT NOT NULL DEFAULT 'unknown'
                               CHECK (medical_facilities IN ('staffed_clinic', 'first_aid', 'none', 'unknown')),
    food_availability          TEXT NOT NULL DEFAULT 'unknown' CHECK (food_availability IN ('adequate', 'limited', 'none', 'unknown')),
    water_availability         TEXT NOT NULL DEFAULT 'unknown' CHECK (water_availability IN ('adequate', 'limited', 'none', 'unknown')),
    electricity_availability   TEXT NOT NULL DEFAULT 'unknown' CHECK (electricity_availability IN ('adequate', 'limited', 'none', 'unknown')),
    sanitation                 TEXT NOT NULL DEFAULT 'unknown' CHECK (sanitation IN ('adequate', 'limited', 'none', 'unknown')),
    facilities_updated_at      TIMESTAMPTZ,
    accessibility_information  TEXT,
    wheelchair_accessible      BOOLEAN,
    elevation_m                DOUBLE PRECISION,
    elevation_source           TEXT,
    source                     TEXT NOT NULL REFERENCES data_sources(source_key),
    source_reference           TEXT,                       -- e.g. OSM element id, official register id
    verification_status        TEXT NOT NULL DEFAULT 'unverified'
                               CHECK (verification_status IN ('official', 'verified', 'unverified', 'demonstration', 'rejected')),
    is_demo                    BOOLEAN NOT NULL DEFAULT FALSE,
    last_verified_at           TIMESTAMPTZ,
    verified_by                BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT occupancy_le_capacity_or_unknown CHECK (
        total_capacity IS NULL OR current_occupancy IS NULL OR current_occupancy <= total_capacity * 2),
    CONSTRAINT demo_flag_consistent CHECK (is_demo = (verification_status = 'demonstration')),
    CONSTRAINT uq_shelter_source_ref UNIQUE (source, source_reference)
);
CREATE INDEX IF NOT EXISTS idx_shelters_geom ON shelters USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_shelters_status ON shelters (operational_status, verification_status);

CREATE TABLE IF NOT EXISTS disaster_events (
    event_id            BIGSERIAL PRIMARY KEY,
    disaster_type       TEXT NOT NULL CHECK (disaster_type IN ('flood', 'cyclone', 'earthquake', 'fire', 'tsunami',
                                       'landslide', 'heavy_rain', 'thunderstorm', 'heatwave', 'cold_wave', 'fog',
                                       'avalanche', 'evacuation_order', 'other')),
    event_kind          TEXT NOT NULL DEFAULT 'warning'
                        CHECK (event_kind IN ('warning', 'watch', 'advisory', 'evacuation_order', 'observation', 'forecast', 'report')),
    severity            TEXT NOT NULL CHECK (severity IN ('extreme', 'severe', 'moderate', 'minor', 'unknown')),
    title               TEXT NOT NULL,
    description         TEXT,
    area_description    TEXT,
    affected_geometry   geography(Geometry, 4326),          -- NULL when the source publishes no geometry
    geometry_kind       TEXT NOT NULL DEFAULT 'none'
                        CHECK (geometry_kind IN ('official_polygon', 'official_point', 'reported_polygon', 'reported_line', 'reported_point', 'none')),
    magnitude           DOUBLE PRECISION,
    source              TEXT NOT NULL REFERENCES data_sources(source_key),
    source_event_id     TEXT NOT NULL,
    source_url          TEXT,
    sender              TEXT,
    is_official         BOOLEAN NOT NULL DEFAULT FALSE,
    is_simulated        BOOLEAN NOT NULL DEFAULT FALSE,
    reported_at         TIMESTAMPTZ NOT NULL,
    expires_at          TIMESTAMPTZ,
    confidence          DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (confidence BETWEEN 0 AND 1),
    raw                 JSONB,
    ingested_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_by          BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    CONSTRAINT uq_event_source UNIQUE (source, source_event_id)
);
CREATE INDEX IF NOT EXISTS idx_events_geom ON disaster_events USING GIST (affected_geometry);
CREATE INDEX IF NOT EXISTS idx_events_active ON disaster_events (expires_at, reported_at);

CREATE TABLE IF NOT EXISTS road_conditions (
    road_id              BIGSERIAL PRIMARY KEY,
    geometry             geography(Geometry, 4326) NOT NULL,
    road_name            TEXT,
    accessibility_status TEXT NOT NULL CHECK (accessibility_status IN ('closed', 'impassable', 'restricted', 'caution', 'open')),
    hazard_type          TEXT NOT NULL CHECK (hazard_type IN ('flooding', 'debris', 'collapse', 'fire', 'landslide', 'traffic_control', 'other')),
    description          TEXT,
    source               TEXT NOT NULL REFERENCES data_sources(source_key),
    is_official          BOOLEAN NOT NULL DEFAULT FALSE,
    is_simulated         BOOLEAN NOT NULL DEFAULT FALSE,
    reported_by          BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    last_updated         TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at           TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_roads_geom ON road_conditions USING GIST (geometry);

CREATE TABLE IF NOT EXISTS shelter_inspections (
    inspection_id          BIGSERIAL PRIMARY KEY,
    shelter_id             BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    inspection_authority   TEXT NOT NULL,
    structural_status      TEXT NOT NULL CHECK (structural_status IN ('verified_safe', 'minor_damage', 'unsafe', 'pending')),
    inspection_date        DATE NOT NULL CHECK (inspection_date <= CURRENT_DATE + 1),
    valid_until            DATE,
    verification_document  TEXT,               -- storage URI (local path or gs://bucket/object)
    document_sha256        TEXT,
    verification_status    TEXT NOT NULL DEFAULT 'submitted' CHECK (verification_status IN ('submitted', 'verified', 'rejected')),
    notes                  TEXT,
    submitted_by           BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    verified_by            BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_inspections_shelter ON shelter_inspections (shelter_id, inspection_date DESC);

CREATE TABLE IF NOT EXISTS shelter_updates (
    update_id       BIGSERIAL PRIMARY KEY,
    shelter_id      BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    occupancy       INTEGER CHECK (occupancy IS NULL OR occupancy >= 0),
    operational_status TEXT,
    food_status     TEXT,
    water_status    TEXT,
    medical_status  TEXT,
    note            TEXT,
    updated_by      BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    timestamp       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_updates_shelter ON shelter_updates (shelter_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS shelter_scores (
    score_id           BIGSERIAL PRIMARY KEY,
    shelter_id         BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    suitability_score  DOUBLE PRECISION NOT NULL CHECK (suitability_score BETWEEN 0 AND 100),
    confidence_score   DOUBLE PRECISION NOT NULL CHECK (confidence_score BETWEEN 0 AND 100),
    eligibility_status TEXT NOT NULL,
    risk_classification TEXT NOT NULL,
    scoring_breakdown  JSONB NOT NULL,
    weights_version    TEXT NOT NULL,
    trigger            TEXT NOT NULL DEFAULT 'scheduled',
    calculated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_scores_shelter ON shelter_scores (shelter_id, calculated_at DESC);

-- OSM-derived health facilities (hospitals/clinics). Operational status is NOT known from OSM.
CREATE TABLE IF NOT EXISTS health_facilities (
    facility_id     BIGSERIAL PRIMARY KEY,
    name            TEXT,
    facility_type   TEXT NOT NULL,
    latitude        DOUBLE PRECISION NOT NULL,
    longitude       DOUBLE PRECISION NOT NULL,
    geom            geography(Point, 4326) GENERATED ALWAYS AS
                    (ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography) STORED,
    emergency       TEXT,
    source          TEXT NOT NULL REFERENCES data_sources(source_key),
    source_reference TEXT NOT NULL,
    tags            JSONB,
    fetched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_facility_source UNIQUE (source, source_reference)
);
CREATE INDEX IF NOT EXISTS idx_facilities_geom ON health_facilities USING GIST (geom);

-- Cached model indicators per location (flood discharge forecast, etc.). Clearly model data.
CREATE TABLE IF NOT EXISTS model_indicators (
    indicator_id    BIGSERIAL PRIMARY KEY,
    shelter_id      BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    indicator       TEXT NOT NULL,              -- 'river_discharge_ratio'
    value           DOUBLE PRECISION,
    details         JSONB,
    source          TEXT NOT NULL REFERENCES data_sources(source_key),
    valid_from      TIMESTAMPTZ NOT NULL DEFAULT now(),
    fetched_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_indicator UNIQUE (shelter_id, indicator)
);

CREATE TABLE IF NOT EXISTS ingestion_runs (
    run_id          BIGSERIAL PRIMARY KEY,
    source_key      TEXT NOT NULL REFERENCES data_sources(source_key),
    started_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at     TIMESTAMPTZ,
    status          TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'error', 'skipped')),
    records         INTEGER,
    error           TEXT
);
CREATE INDEX IF NOT EXISTS idx_runs_source ON ingestion_runs (source_key, started_at DESC);

-- Append-only audit trail of every administrative change.
CREATE TABLE IF NOT EXISTS audit_log (
    audit_id     BIGSERIAL PRIMARY KEY,
    actor_id     BIGINT REFERENCES users(user_id) ON DELETE SET NULL,
    actor_email  TEXT,
    action       TEXT NOT NULL,
    entity_type  TEXT NOT NULL,
    entity_id    TEXT,
    before_state JSONB,
    after_state  JSONB,
    ip_address   TEXT,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity_type, entity_id, created_at DESC);

CREATE OR REPLACE FUNCTION audit_log_immutable() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_immutable ON audit_log;
CREATE TRIGGER trg_audit_immutable BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_immutable();

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_shelters_touch ON shelters;
CREATE TRIGGER trg_shelters_touch BEFORE UPDATE ON shelters
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
