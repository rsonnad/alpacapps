-- Work-evidence analysis flag (photos + daily work-done description) — gates pay.
--
-- Request: REQUEST-work-evidence-analysis.md (Rahul, 2026-12-18).
--
-- For an associate with associate_profiles.work_evidence_analysis_required = true:
--   * Every closed time entry (clock-out, manual entry, description edit, photo
--     add/remove/replace) is queued for analysis: time_entries.work_evidence_status
--     = 'pending'. The work-evidence-review edge function (Gemini vision, same
--     pattern as event-photo-review / verify-identity) then writes a verdict row
--     to work_evidence_reviews and sets work_evidence_status to clear / unclear /
--     missing. The client calls it immediately; a */5 cron scan picks up anything
--     the client missed.
--   * Pay gate, on the existing payment_status flow (no parallel state):
--     any verdict other than 'clear' (including 'pending') holds the entry at
--     payment_status = 'pending_review'. A 'clear' verdict lifts the hold back to
--     'unpaid', where the normal payout paths pick it up. Payout code skips
--     pending_review entries, and a payout_time_entries trigger refuses to claim
--     a held entry, so no money path can pay it.
--   * Completeness gate (addendum, Rahul 2026-12-18): for EVERY associate in
--     scope of public.work_evidence_completeness_applies() — currently ALL
--     associates — a check-out with no work description, or no photos (unless
--     the session was marked "Photos Not Relevant"), is incomplete: it is queued
--     and held exactly like a flagged entry, and the associate sees "Process
--     incomplete: pay will be processed after completion and review." at
--     check-out. Unflagged entries get the deterministic checks only (no model);
--     flagged entries still need a clear analysis verdict. The hold lifts on the
--     same re-check path once complete and verified.
--     SCOPE SWITCH: work_evidence_completeness_applies() is the ONE place. To
--     narrow back to flagged-only, change its body (see section 4b).
--   * Associates outside the gate (only possible once the scope is narrowed):
--     work_evidence_status stays NULL and nothing here touches their entries.
--   * Turning the flag ON is not retroactive (only entries closed/edited after
--     that are analysed). Turning it OFF releases that associate's holds.
--
-- Apply BEFORE deploying the updated edge functions (pay-pending-associates,
-- stripe-payout, paypal-payout, weekly-payroll-summary filter on the columns
-- added here). Idempotent — safe to re-run.

-- 1. The flag ----------------------------------------------------------------

ALTER TABLE public.associate_profiles
  ADD COLUMN IF NOT EXISTS work_evidence_analysis_required boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.associate_profiles.work_evidence_analysis_required IS
  'Require photo & work-description analysis before pay. When true, each closed time entry is analysed by the work-evidence-review edge function and held at payment_status=pending_review until its verdict is clear. See 20261218_work_evidence_analysis.sql.';

-- 2. Per-entry verdict cache on time_entries ----------------------------------

ALTER TABLE public.time_entries
  ADD COLUMN IF NOT EXISTS work_evidence_status text,
  ADD COLUMN IF NOT EXISTS work_evidence_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS work_evidence_reviewed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'time_entries_work_evidence_status_check') THEN
    ALTER TABLE public.time_entries
      ADD CONSTRAINT time_entries_work_evidence_status_check
      CHECK (work_evidence_status IS NULL OR work_evidence_status IN ('pending', 'clear', 'unclear', 'missing'));
  END IF;
END $$;

COMMENT ON COLUMN public.time_entries.work_evidence_status IS
  'NULL = entry not gated (closed before this feature, or associate neither flagged nor inside work_evidence_completeness_applies()). pending = queued; clear / unclear / missing = latest verdict (history in work_evidence_reviews). Anything but clear holds the entry at payment_status=pending_review. Only server-side code (service role) may set it.';

CREATE INDEX IF NOT EXISTS idx_time_entries_work_evidence_pending
  ON public.time_entries (work_evidence_requested_at)
  WHERE work_evidence_status = 'pending';

-- 3. Verdict history -----------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.work_evidence_reviews (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  time_entry_id        uuid NOT NULL REFERENCES public.time_entries(id) ON DELETE CASCADE,
  associate_id         uuid NOT NULL REFERENCES public.associate_profiles(id) ON DELETE CASCADE,
  work_date            date NOT NULL,
  status               text NOT NULL CHECK (status IN ('clear', 'unclear', 'missing')),
  reasons              jsonb NOT NULL DEFAULT '[]'::jsonb,   -- human-readable strings, shown to admin + emailed
  photo_count          integer NOT NULL DEFAULT 0,
  photos_analysed      integer NOT NULL DEFAULT 0,
  description_snapshot text,
  trigger              text,                                 -- clock_out / description_edit / photo_change / cron / manual
  model                text,
  ai_result            jsonb,                                -- raw model output, for audit
  superseded           boolean NOT NULL DEFAULT false,       -- entry changed again while this ran; verdict not applied
  analysed_at          timestamptz NOT NULL DEFAULT now(),
  email_sent_at        timestamptz,
  email_to             text,
  email_status         text                                  -- sent / pending_approval / failed / dry_run
);

CREATE INDEX IF NOT EXISTS idx_work_evidence_reviews_entry
  ON public.work_evidence_reviews (time_entry_id, analysed_at DESC);
CREATE INDEX IF NOT EXISTS idx_work_evidence_reviews_associate
  ON public.work_evidence_reviews (associate_id, work_date DESC);

COMMENT ON TABLE public.work_evidence_reviews IS
  'One row per work-evidence analysis run (work-evidence-review edge function). email_sent_at logs the fix-it email so re-runs never re-send for the same verdict.';

ALTER TABLE public.work_evidence_reviews ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.work_evidence_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.work_evidence_reviews TO authenticated;
GRANT ALL ON public.work_evidence_reviews TO service_role;

DROP POLICY IF EXISTS "Associate reads own work evidence reviews or staff reads all" ON public.work_evidence_reviews;
CREATE POLICY "Associate reads own work evidence reviews or staff reads all"
ON public.work_evidence_reviews FOR SELECT TO authenticated
USING (
  (SELECT public.is_staff_or_admin_user()) OR associate_id IN (
    SELECT ap.id FROM public.associate_profiles ap
    JOIN public.app_users u ON u.id = ap.app_user_id
    WHERE u.auth_user_id = (SELECT auth.uid())
  )
);

-- 4. Helpers ------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.work_evidence_required(p_associate_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT work_evidence_analysis_required FROM associate_profiles WHERE id = p_associate_id), false)
$$;

REVOKE ALL ON FUNCTION public.work_evidence_required(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_evidence_required(uuid) TO authenticated, service_role;

-- 4b. Completeness-gate SCOPE SWITCH — the one place -------------------------------
-- Rahul 2026-12-18: "When they submit check out, if there is no description of
-- work and no photos, give them a note that process is incomplete and pay will be
-- processed after completion and review. Then don't mark it as ready to pay until
-- we have it and it has been verified." — unqualified, so ALL associates.
--
-- To narrow the completeness gate back to flagged associates only, replace the
-- body with:   SELECT public.work_evidence_required(p_associate_id)
-- and release entries that fall out of scope (one-off):
--   UPDATE time_entries SET work_evidence_status = NULL,
--          payment_status = CASE WHEN payment_status = 'pending_review' THEN 'unpaid' ELSE payment_status END
--    WHERE work_evidence_status IS NOT NULL AND payment_status <> 'paid'
--      AND NOT public.work_evidence_gated(associate_id);
-- Everything else (triggers, edge function, UI) follows from this function.

CREATE OR REPLACE FUNCTION public.work_evidence_completeness_applies(p_associate_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT true   -- scope: ALL associates
$$;

-- Entry is queued/held by this feature: flagged for full analysis, or inside the
-- completeness gate.
CREATE OR REPLACE FUNCTION public.work_evidence_gated(p_associate_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.work_evidence_required(p_associate_id)
      OR public.work_evidence_completeness_applies(p_associate_id)
$$;

REVOKE ALL ON FUNCTION public.work_evidence_completeness_applies(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.work_evidence_gated(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.work_evidence_completeness_applies(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.work_evidence_gated(uuid) TO authenticated, service_role;

-- 5. time_entries guard: queue analysis + pay gate -----------------------------
-- SECURITY INVOKER on purpose: current_user tells us whether the write came from
-- a browser (anon/authenticated) or from server code (service_role, or a
-- SECURITY DEFINER function below). Browsers can never set the verdict or lift
-- a hold themselves.

CREATE OR REPLACE FUNCTION public.work_evidence_time_entry_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_browser boolean := current_user IN ('anon', 'authenticated');
BEGIN
  IF v_browser THEN
    IF TG_OP = 'INSERT' THEN
      NEW.work_evidence_status := NULL;
      NEW.work_evidence_requested_at := NULL;
      NEW.work_evidence_reviewed_at := NULL;
    ELSE
      NEW.work_evidence_status := OLD.work_evidence_status;
      NEW.work_evidence_requested_at := OLD.work_evidence_requested_at;
      NEW.work_evidence_reviewed_at := OLD.work_evidence_reviewed_at;
    END IF;
  END IF;

  IF NEW.clock_out IS NULL OR NOT public.work_evidence_gated(NEW.associate_id) THEN
    RETURN NEW;
  END IF;

  -- A browser (admin "mark paid" UI included) may not mark a held entry paid.
  -- Server payout code can't get here with a held entry: the claim trigger on
  -- payout_time_entries stops it before any money moves.
  IF v_browser AND NEW.payment_status = 'paid'
     AND (TG_OP = 'INSERT' OR OLD.payment_status IS DISTINCT FROM 'paid')
     AND NEW.work_evidence_status IS NOT NULL AND NEW.work_evidence_status <> 'clear' THEN
    RAISE EXCEPTION 'work_evidence_hold: this entry''s work-done description/photos have not passed analysis (status %), so it cannot be paid yet', NEW.work_evidence_status
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.payment_status = 'paid' THEN
    RETURN NEW;
  END IF;

  -- (Re)queue when the day is submitted, its description changes, or its
  -- "Photos Not Relevant" choice changes.
  IF TG_OP = 'INSERT'
     OR OLD.clock_out IS NULL
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.photos_not_relevant IS DISTINCT FROM OLD.photos_not_relevant THEN
    NEW.work_evidence_status := 'pending';
    NEW.work_evidence_requested_at := clock_timestamp();
  END IF;

  -- Pay gate on the existing payment_status flow.
  IF NEW.work_evidence_status = 'clear' THEN
    IF NEW.payment_status = 'pending_review'
       AND (TG_OP = 'INSERT' OR OLD.work_evidence_status IS DISTINCT FROM 'clear') THEN
      NEW.payment_status := 'unpaid';          -- re-analysis passed: hold lifts
    END IF;
  ELSIF NEW.work_evidence_status IS NOT NULL THEN
    IF NEW.payment_status IN ('unpaid', 'approved') THEN
      NEW.payment_status := 'pending_review';  -- pending / unclear / missing: hold
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_evidence_time_entry_guard ON public.time_entries;
CREATE TRIGGER trg_work_evidence_time_entry_guard
  BEFORE INSERT OR UPDATE ON public.time_entries
  FOR EACH ROW EXECUTE FUNCTION public.work_evidence_time_entry_guard();

-- 6. Photo changes re-queue the day ---------------------------------------------
-- A photo tied to an entry re-queues that entry. A photo uploaded later for a
-- date (time_entry_id NULL, work_date set — the "backdated photo" path) re-queues
-- that associate's closed entries on that Central day.

CREATE OR REPLACE FUNCTION public.work_evidence_requeue(p_entry uuid, p_associate uuid, p_date date)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_entry IS NULL AND (p_associate IS NULL OR p_date IS NULL) THEN
    RETURN;
  END IF;
  UPDATE time_entries te
     SET work_evidence_status = 'pending',
         work_evidence_requested_at = clock_timestamp()
   WHERE te.clock_out IS NOT NULL
     AND te.payment_status <> 'paid'
     AND public.work_evidence_gated(te.associate_id)
     AND (
       (p_entry IS NOT NULL AND te.id = p_entry)
       OR (p_entry IS NULL AND te.associate_id = p_associate
           AND (te.clock_in AT TIME ZONE 'America/Chicago')::date = p_date)
     );
END;
$$;

REVOKE ALL ON FUNCTION public.work_evidence_requeue(uuid, uuid, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.work_evidence_photo_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP IN ('INSERT', 'UPDATE') AND NEW.event_request_id IS NULL THEN
    PERFORM public.work_evidence_requeue(NEW.time_entry_id, NEW.associate_id, NEW.work_date);
  END IF;
  IF TG_OP IN ('DELETE', 'UPDATE') AND OLD.event_request_id IS NULL THEN
    PERFORM public.work_evidence_requeue(OLD.time_entry_id, OLD.associate_id, OLD.work_date);
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_evidence_photo_changed ON public.work_photos;
CREATE TRIGGER trg_work_evidence_photo_changed
  AFTER INSERT OR DELETE OR UPDATE OF media_id, time_entry_id, work_date ON public.work_photos
  FOR EACH ROW EXECUTE FUNCTION public.work_evidence_photo_changed();

-- 7. Payout claim backstop --------------------------------------------------------
-- payout_time_entries is where every payout path claims entries before money
-- moves (UNIQUE(time_entry_id) double-pay guard). Refuse to claim a held entry.

CREATE OR REPLACE FUNCTION public.work_evidence_block_held_claim()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status text;
BEGIN
  SELECT te.work_evidence_status INTO v_status
    FROM time_entries te
   WHERE te.id = NEW.time_entry_id
     AND te.payment_status = 'pending_review'
     AND te.work_evidence_status IS NOT NULL
     AND te.work_evidence_status <> 'clear';
  IF FOUND THEN
    RAISE EXCEPTION 'work_evidence_hold: time entry % is held (work evidence %), not payable', NEW.time_entry_id, v_status
      USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_evidence_block_held_claim ON public.payout_time_entries;
CREATE TRIGGER trg_work_evidence_block_held_claim
  BEFORE INSERT ON public.payout_time_entries
  FOR EACH ROW EXECUTE FUNCTION public.work_evidence_block_held_claim();

-- 8. Flag turned off → drop back to the completeness gate, or release ----------------
-- Still inside the completeness gate: non-clear entries are re-queued so the
-- deterministic completeness check decides (complete + verified → hold lifts).
-- Outside it (scope narrowed): holds are released, as before.

CREATE OR REPLACE FUNCTION public.work_evidence_flag_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(OLD.work_evidence_analysis_required, false) AND NOT COALESCE(NEW.work_evidence_analysis_required, false)
     AND public.work_evidence_gated(NEW.id) THEN
    UPDATE time_entries
       SET work_evidence_status = 'pending',
           work_evidence_requested_at = clock_timestamp()
     WHERE associate_id = NEW.id
       AND work_evidence_status IS NOT NULL
       AND work_evidence_status <> 'clear'
       AND payment_status <> 'paid';
  ELSIF COALESCE(OLD.work_evidence_analysis_required, false) AND NOT COALESCE(NEW.work_evidence_analysis_required, false) THEN
    UPDATE time_entries
       SET work_evidence_status = NULL,
           payment_status = CASE WHEN payment_status = 'pending_review' THEN 'unpaid' ELSE payment_status END
     WHERE associate_id = NEW.id
       AND work_evidence_status IS NOT NULL
       AND payment_status <> 'paid';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_work_evidence_flag_changed ON public.associate_profiles;
CREATE TRIGGER trg_work_evidence_flag_changed
  AFTER UPDATE OF work_evidence_analysis_required ON public.associate_profiles
  FOR EACH ROW EXECUTE FUNCTION public.work_evidence_flag_changed();

-- 9. Fix-it email: approval gate starts ON ----------------------------------------
-- Standing order (PRODUCTDESIGN.md, 2026-11-27): nothing new goes to an associate
-- until Rahul has approved a preview. The first fix-it email is therefore held in
-- pending_email_approvals and Rahul gets the usual approval email with a preview.
-- "Approve All" there sets requires_approval=false for this type, and from then on
-- every fix-it email goes out the moment the verdict is produced. DO NOTHING so a
-- re-run never re-closes a gate Rahul has opened.

INSERT INTO email_type_approval_config (email_type, requires_approval)
VALUES ('work_evidence_fix_request', true)
ON CONFLICT (email_type) DO NOTHING;

-- 10. Backup scan: analyse anything still pending (client call missed / failed) -------

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'work-evidence-review-scan') THEN
    PERFORM cron.schedule(
      'work-evidence-review-scan',
      '*/5 * * * *',
      $cron$select public.payroll_cron_post('work-evidence-review-scan', 'https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/work-evidence-review')$cron$
    );
  END IF;
END $$;
