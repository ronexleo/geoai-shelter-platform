-- Migration 0005: Mesh Offline Sharing, Family Reunification Hub, "I'm Safe" Broadcast,
-- Route Congestion Forecast, and Audio Beacon preference.

-- 1.1 Mesh Offline Sharing
CREATE TABLE IF NOT EXISTS mesh_messages (
    id SERIAL PRIMARY KEY,
    message_id UUID DEFAULT gen_random_uuid() UNIQUE,
    payload_type VARCHAR(50) NOT NULL,
    payload JSONB NOT NULL,
    sender_device_id VARCHAR(100),
    sender_lat DOUBLE PRECISION,
    sender_lon DOUBLE PRECISION,
    ttl_hours INTEGER DEFAULT 24,
    delivered BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT now(),
    is_simulated BOOLEAN DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_mesh_messages_created ON mesh_messages (created_at DESC);

-- 1.2 Family Reunification Hub
CREATE TABLE IF NOT EXISTS reunification_profiles (
    id SERIAL PRIMARY KEY,
    reunification_code VARCHAR(20) UNIQUE NOT NULL,
    seeker_name VARCHAR(200),
    seeker_contact VARCHAR(200),
    missing_person_name VARCHAR(200),
    missing_person_description TEXT,
    shelter_id BIGINT REFERENCES shelters(shelter_id) ON DELETE SET NULL,
    status VARCHAR(30) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT now(),
    matched_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ DEFAULT now() + interval '7 days'
);

CREATE TABLE IF NOT EXISTS reunification_matches (
    id SERIAL PRIMARY KEY,
    profile_id INTEGER REFERENCES reunification_profiles(id) ON DELETE CASCADE,
    matched_profile_id INTEGER REFERENCES reunification_profiles(id) ON DELETE CASCADE,
    shelter_id BIGINT REFERENCES shelters(shelter_id) ON DELETE SET NULL,
    match_confidence INTEGER,
    matched_at TIMESTAMPTZ DEFAULT now(),
    notified BOOLEAN DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_reunification_code ON reunification_profiles (reunification_code);
CREATE INDEX IF NOT EXISTS idx_reunification_status ON reunification_profiles (status);

-- 1.3 "I'm Safe" Broadcast
CREATE TABLE IF NOT EXISTS emergency_contacts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(100),
    contact_name VARCHAR(200) NOT NULL,
    contact_phone VARCHAR(50) NOT NULL,
    contact_email VARCHAR(200),
    relationship VARCHAR(50),
    is_primary BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS safety_broadcasts (
    id SERIAL PRIMARY KEY,
    user_id VARCHAR(100),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    status_message TEXT DEFAULT 'I am safe',
    shelter_id BIGINT REFERENCES shelters(shelter_id) ON DELETE SET NULL,
    sent_via VARCHAR(30) DEFAULT 'simulated_sms',
    recipients_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_safety_broadcasts_created ON safety_broadcasts (created_at DESC);

-- 1.4 Route Congestion Forecast
CREATE TABLE IF NOT EXISTS navigation_intents (
    id SERIAL PRIMARY KEY,
    session_id VARCHAR(100) NOT NULL,
    shelter_id BIGINT REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    origin_lat DOUBLE PRECISION,
    origin_lon DOUBLE PRECISION,
    route_geometry JSONB,
    headcount INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT now(),
    expires_at TIMESTAMPTZ DEFAULT now() + interval '2 hours'
);

CREATE TABLE IF NOT EXISTS congestion_forecasts (
    id SERIAL PRIMARY KEY,
    road_segment_hash VARCHAR(100) NOT NULL,
    predicted_congestion INTEGER DEFAULT 0,
    affected_shelter_ids INTEGER[],
    forecast_at TIMESTAMPTZ DEFAULT now(),
    valid_until TIMESTAMPTZ DEFAULT now() + interval '1 hour'
);
CREATE INDEX IF NOT EXISTS idx_nav_intents_shelter ON navigation_intents (shelter_id);
CREATE INDEX IF NOT EXISTS idx_nav_intents_created ON navigation_intents (created_at DESC);

-- 1.5 Audio Beacon preference
ALTER TABLE users ADD COLUMN IF NOT EXISTS audio_beacon_enabled BOOLEAN DEFAULT FALSE;
