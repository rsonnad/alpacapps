-- Add event capacity to spaces: max number of people the space can hold for an event.
-- Nullable = not yet measured. Used to plan multi-space events (e.g. LCI stations).

ALTER TABLE spaces ADD COLUMN IF NOT EXISTS event_capacity integer;

ALTER TABLE spaces DROP CONSTRAINT IF EXISTS spaces_event_capacity_nonneg;
ALTER TABLE spaces ADD CONSTRAINT spaces_event_capacity_nonneg
  CHECK (event_capacity IS NULL OR event_capacity >= 0);

COMMENT ON COLUMN spaces.event_capacity IS 'Max number of people the space can hold for an event (optional)';

-- Make PostgREST pick up the new column immediately
NOTIFY pgrst, 'reload schema';
