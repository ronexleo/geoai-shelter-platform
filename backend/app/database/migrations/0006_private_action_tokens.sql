-- Private action tokens prevent anyone who knows a public record ID from cancelling it.
ALTER TABLE sos_alerts ADD COLUMN IF NOT EXISTS cancellation_token TEXT;
CREATE INDEX IF NOT EXISTS idx_sos_cancellation_token ON sos_alerts (cancellation_token);

ALTER TABLE shelter_reservations ADD COLUMN IF NOT EXISTS cancellation_token TEXT;
CREATE INDEX IF NOT EXISTS idx_reservation_cancellation_token ON shelter_reservations (cancellation_token);
