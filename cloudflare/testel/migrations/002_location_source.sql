-- Budget-paced history (2026-12-03): the poller writes a row every 15 min for
-- each tracked car. Rows without a fresh vehicle_data fetch carry the last fix.
--   location_source: 'observed' | 'carried' (asleep/offline) | 'unverified' (awake, not fetched)
--   location_fix_at: when the latitude/longitude in the row were actually read
ALTER TABLE tesla_vehicle_snapshots ADD COLUMN location_source TEXT;
ALTER TABLE tesla_vehicle_snapshots ADD COLUMN location_fix_at TEXT;
