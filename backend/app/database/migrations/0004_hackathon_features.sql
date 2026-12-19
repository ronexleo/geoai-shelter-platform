-- Migration 0004: SOS Emergency Broadcasts, Shelter Supply Inventory, and Special Needs Flags
-- Fully idempotent and backwards-compatible with existing schemas.

CREATE TABLE IF NOT EXISTS sos_alerts (
    id SERIAL PRIMARY KEY,
    user_name VARCHAR(200),
    contact_id VARCHAR(100),
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    party_size INTEGER NOT NULL DEFAULT 1,
    medical_needs TEXT,
    message TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'acknowledged', 'resolved')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by VARCHAR(100),
    geom GEOGRAPHY(POINT, 4326) GENERATED ALWAYS AS (
        ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography
    ) STORED
);

CREATE INDEX IF NOT EXISTS idx_sos_alerts_geom ON sos_alerts USING GIST (geom);
CREATE INDEX IF NOT EXISTS idx_sos_alerts_status ON sos_alerts (status);
CREATE INDEX IF NOT EXISTS idx_sos_alerts_created_at ON sos_alerts (created_at DESC);

CREATE TABLE IF NOT EXISTS shelter_supply_inventory (
    shelter_id BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    resource_type VARCHAR(50) NOT NULL CHECK (resource_type IN ('food_kits', 'water_liters', 'blankets', 'medicine_kits')),
    quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    unit VARCHAR(20) NOT NULL DEFAULT 'units',
    last_restocked TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (shelter_id, resource_type)
);

CREATE INDEX IF NOT EXISTS idx_supply_inventory_resource ON shelter_supply_inventory (resource_type, quantity);

ALTER TABLE shelters ADD COLUMN IF NOT EXISTS pet_friendly BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shelters ADD COLUMN IF NOT EXISTS baby_friendly BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE shelters ADD COLUMN IF NOT EXISTS elderly_friendly BOOLEAN NOT NULL DEFAULT FALSE;
