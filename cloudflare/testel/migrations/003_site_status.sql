-- Site status per snapshot (2026-12-18). The poller derives it from the row's
-- latitude/longitude vs the Alpaca Playhouse geofence (tesla-poller/worker.js,
-- SITE_LAT/SITE_LON/SITE_RADIUS_M, default 150 m around the parcel centroid).
--   'on_site' | 'off_site' | NULL (no coordinates)
-- Read it together with location_source: on 'unverified' rows it describes the
-- last fix (location_fix_at), not necessarily where the car is now.
-- Apply BEFORE deploying the testel worker that lists site_status in SNAPSHOT_COLS.
ALTER TABLE tesla_vehicle_snapshots ADD COLUMN site_status TEXT;
