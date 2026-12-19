-- 0003_reservations_and_contacts.sql
-- Adds shelter contact details and real-time visitor space reservations (coming / arrived / cancelled).

ALTER TABLE shelters
    ADD COLUMN IF NOT EXISTS contact_person TEXT,
    ADD COLUMN IF NOT EXISTS contact_phone  TEXT,
    ADD COLUMN IF NOT EXISTS contact_email  TEXT;

-- Backfill clearly labelled emergency/demo contact details where missing
UPDATE shelters
SET
    contact_person = COALESCE(contact_person, CASE WHEN is_demo THEN 'Shelter Coordinator (Demo)' ELSE 'Local Emergency Desk' END),
    contact_phone  = COALESCE(contact_phone,  CASE WHEN is_demo THEN '+91-1078 (Demo Desk)' ELSE '112 / 1078' END),
    contact_email  = COALESCE(contact_email,  CASE WHEN is_demo THEN 'shelter-demo@geoai.local' ELSE NULL END)
WHERE contact_person IS NULL OR contact_phone IS NULL;

CREATE TABLE IF NOT EXISTS shelter_reservations (
    reservation_id  BIGSERIAL PRIMARY KEY,
    booking_code    TEXT NOT NULL UNIQUE,
    shelter_id      BIGINT NOT NULL REFERENCES shelters(shelter_id) ON DELETE CASCADE,
    user_name       TEXT NOT NULL CHECK (length(user_name) BETWEEN 1 AND 200),
    contact_id      TEXT NOT NULL CHECK (length(contact_id) BETWEEN 3 AND 200),
    party_size      INTEGER NOT NULL DEFAULT 1 CHECK (party_size BETWEEN 1 AND 20),
    special_needs   TEXT,
    status          TEXT NOT NULL DEFAULT 'coming' CHECK (status IN ('coming', 'arrived', 'cancelled')),
    cancel_reason   TEXT,
    origin_lat      DOUBLE PRECISION,
    origin_lon      DOUBLE PRECISION,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    cancelled_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_reservations_shelter_status ON shelter_reservations (shelter_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reservations_code ON shelter_reservations (booking_code);

DROP TRIGGER IF EXISTS trg_reservations_touch ON shelter_reservations;
CREATE TRIGGER trg_reservations_touch BEFORE UPDATE ON shelter_reservations
    FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
