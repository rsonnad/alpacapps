-- Email the old and new times when an associate's schedule changes.
-- weekly-schedule-report (action "changes") reads schedule_edits and stamps
-- notified_at on the rows it has emailed about.

ALTER TABLE public.schedule_edits
  ADD COLUMN IF NOT EXISTS notified_at timestamptz;

COMMENT ON COLUMN public.schedule_edits.notified_at IS
  'When the schedule-change notice (weekly-schedule-report action=changes) emailed about this edit (NULL = not yet). Rows before 2026-12-03 were stamped at migration time.';

-- Don't email history: everything already logged counts as notified.
UPDATE public.schedule_edits SET notified_at = now() WHERE notified_at IS NULL;

CREATE INDEX IF NOT EXISTS schedule_edits_unnotified_idx
  ON public.schedule_edits (associate_id, edited_at)
  WHERE notified_at IS NULL;
