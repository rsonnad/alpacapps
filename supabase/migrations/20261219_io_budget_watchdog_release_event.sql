-- 2026-12-19: Disk IO budget depletion → deploys blocked.
--
-- Symptom: the deploy's record_release_event RPC hit statement_timeout (57014,
-- authenticator role = 8s) five times in a row, and the db / rest health checks
-- went UNHEALTHY. release_events itself is tiny (2 240 rows, 2 MB); the RPC was a
-- victim, not the cause.
--
-- Cause (pg_stat_statements): public.payroll_cron_watchdog(), run hourly by
-- pg_cron job 80, averaged 40 s per call and had read 195 M shared blocks
-- (~1.5 TB) over 1 839 calls. Its step (c) filtered cron.job_run_details
-- (338 MB, never purged, only a PK on runid) by start_time, i.e. a full scan
-- every hour on an instance with 224 MB shared_buffers.
--
-- Fix:
--   1. payroll_cron_watchdog(): bound step (c) by runid (PK range scan of the
--      newest runs). Behaviour is unchanged: same rows, same alerts.
--   2. record_release_event(): count today's releases with a pushed_at range
--      (indexed) instead of to_char(pushed_at) = ... (not indexable). Same result.
--
-- Supersedes the function bodies in 20261004_payroll_cron_watchdog.sql and
-- 20260212_release_version_format.sql. Idempotent.

CREATE OR REPLACE FUNCTION public.payroll_cron_watchdog()
RETURNS integer   -- number of problems alerted on this run
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  resend_key text;
  body_text  text;
  n          integer;
  rid        bigint;
  max_runid  bigint;
BEGIN
  -- a. Copy outcomes from pg_net before its ~6 h purge.
  UPDATE public.payroll_cron_requests r
     SET checked_at       = now(),
         status_code      = h.status_code,
         timed_out        = h.timed_out,
         error_msg        = h.error_msg,
         response_excerpt = left(h.content, 500)
    FROM net._http_response h
   WHERE h.id = r.request_id
     AND r.checked_at IS NULL;

  -- b. No response row after 15 min: pg_net worker down, or already purged.
  UPDATE public.payroll_cron_requests
     SET checked_at = now(),
         error_msg  = 'No pg_net response row 15+ min after the request (worker down or response purged)'
   WHERE checked_at IS NULL
     AND request_id IS NOT NULL
     AND requested_at < now() - interval '15 minutes';

  -- c. Payroll cron runs that errored before posting (e.g. payroll_cron_post raised).
  --    cron.job_run_details (owned by supabase_admin, so we cannot index it) only
  --    has a primary key on runid. Filtering by start_time alone forced a full
  --    scan of the whole history every hour (~40 s, ~20 GB/day of disk reads),
  --    which drained the project's Disk IO budget (2026-12-19). runid is a
  --    sequence, so "the last 5 000 runs" (~2.4 days at ~2 100 runs/day) is a
  --    cheap PK range scan over the newest heap pages. Dynamic SQL so the bound
  --    is a literal and the planner always picks the index.
  SELECT max(runid) INTO max_runid FROM cron.job_run_details;
  IF max_runid IS NOT NULL THEN
    EXECUTE format($q$
      INSERT INTO public.payroll_cron_requests
             (cron_runid, job_name, url, requested_at, checked_at, error_msg)
      SELECT d.runid, j.jobname, '(cron job failed before posting)', d.start_time, now(),
             'pg_cron run failed: ' || left(coalesce(d.return_message, ''), 450)
        FROM cron.job_run_details d
        JOIN cron.job j ON j.jobid = d.jobid
       WHERE d.runid > %s
         AND d.status = 'failed'
         AND d.start_time > now() - interval '1 day'
         AND j.command ILIKE '%%payroll_cron_post%%'
      ON CONFLICT (cron_runid) DO NOTHING
    $q$, max_runid - 5000);
  END IF;

  -- d. Anything unhealthy and not yet alerted?
  SELECT count(*),
         string_agg(
           format(E'• %s  [%s UTC]\n  %s\n  status: %s%s%s\n  response: %s',
                  job_name,
                  to_char(requested_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI'),
                  url,
                  coalesce(status_code::text, 'none'),
                  CASE WHEN timed_out THEN ' (timed out)' ELSE '' END,
                  CASE WHEN error_msg IS NOT NULL THEN E'\n  error: ' || error_msg ELSE '' END,
                  coalesce(left(response_excerpt, 300), '-')),
           E'\n\n' ORDER BY requested_at)
    INTO n, body_text
    FROM public.payroll_cron_requests
   WHERE checked_at IS NOT NULL
     AND alerted_at IS NULL
     AND (status_code IS NULL OR status_code NOT BETWEEN 200 AND 299
          OR timed_out IS TRUE OR error_msg IS NOT NULL);

  IF n = 0 THEN
    RETURN 0;
  END IF;

  SELECT decrypted_secret INTO resend_key
    FROM vault.decrypted_secrets WHERE name = 'resend_api_key' LIMIT 1;
  IF resend_key IS NULL THEN
    RAISE EXCEPTION 'payroll_cron_watchdog: % failed payroll call(s) but Vault secret resend_api_key is missing', n;
  END IF;

  rid := net.http_post(
    url := 'https://api.resend.com/emails',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || resend_key,
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'from', 'Alpaca Playhouse <notifications@alpacaplayhouse.com>',
      -- Keep in sync with ADMIN_ALERT_EMAILS in pay-pending-associates.
      'to', jsonb_build_array('alpacaplayhouse@gmail.com', 'rahulioson@gmail.com'),
      'subject', format('⚠️ Payroll cron: %s failed call(s)', n),
      'text', E'A scheduled payroll call to a Supabase edge function did not succeed. '
              'The function rejected or never handled the request, so its own alerts did not run '
              'and nobody may have been paid.\n\n'
              || body_text ||
              E'\n\nA 401 {"error":"Invalid auth token"} usually means the Vault secret service_role_key '
              'no longer matches the functions'' SUPABASE_SERVICE_ROLE_KEY (see public.payroll_cron_bearer()).\n\n'
              'Details: select * from public.payroll_cron_requests order by id desc;\n'
              '— payroll_cron_watchdog (pg_cron, hourly)'
    ),
    timeout_milliseconds := 15000
  );

  UPDATE public.payroll_cron_requests
     SET alerted_at = now(), alert_request_id = rid
   WHERE checked_at IS NOT NULL
     AND alerted_at IS NULL
     AND (status_code IS NULL OR status_code NOT BETWEEN 200 AND 299
          OR timed_out IS TRUE OR error_msg IS NOT NULL);

  RETURN n;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_release_event(
  p_push_sha text,
  p_branch text DEFAULT 'main',
  p_compare_from_sha text DEFAULT NULL,
  p_compare_to_sha text DEFAULT NULL,
  p_pushed_at timestamptz DEFAULT now(),
  p_actor_login text DEFAULT 'unknown',
  p_actor_id text DEFAULT NULL,
  p_source text DEFAULT 'unknown',
  p_model_code text DEFAULT NULL,
  p_machine_name text DEFAULT NULL,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  p_commits jsonb DEFAULT '[]'::jsonb
)
RETURNS release_events
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event release_events;
  v_commit jsonb;
  v_idx integer := 0;
  v_austin_ts timestamp;
  v_date_str text;
  v_day_count integer;
  v_time_str text;
  v_display text;
BEGIN
  IF p_push_sha IS NULL OR length(trim(p_push_sha)) = 0 THEN
    RAISE EXCEPTION 'p_push_sha is required';
  END IF;

  IF p_compare_to_sha IS NULL OR length(trim(p_compare_to_sha)) = 0 THEN
    p_compare_to_sha := p_push_sha;
  END IF;

  -- Compute display version in Austin local time (America/Chicago).
  -- Format: vYYMMDD.NN H:MMa  where NN = daily counter (01, 02, …)
  v_austin_ts := COALESCE(p_pushed_at, now()) AT TIME ZONE 'America/Chicago';
  v_date_str  := to_char(v_austin_ts, 'YYMMDD');

  -- Range on pushed_at (uses idx_release_events_pushed_at) instead of
  -- to_char(pushed_at ...) = ..., which could not use any index.
  SELECT COUNT(*) INTO v_day_count
  FROM release_events
  WHERE pushed_at >= (date_trunc('day', v_austin_ts) AT TIME ZONE 'America/Chicago')
    AND pushed_at <  ((date_trunc('day', v_austin_ts) + interval '1 day') AT TIME ZONE 'America/Chicago');

  v_time_str := to_char(v_austin_ts, 'FMHH12:MI')
    || CASE WHEN EXTRACT(HOUR FROM v_austin_ts) < 12 THEN 'a' ELSE 'p' END;

  v_display := 'v' || v_date_str || '.' || lpad((v_day_count + 1)::text, 2, '0') || ' ' || v_time_str;

  -- Upsert: on conflict (same push SHA), keep existing display_version.
  INSERT INTO release_events (
    display_version, push_sha, branch, compare_from_sha, compare_to_sha,
    pushed_at, actor_login, actor_id, source, model_code, machine_name, metadata
  )
  VALUES (
    v_display,
    p_push_sha,
    COALESCE(NULLIF(trim(p_branch), ''), 'main'),
    NULLIF(trim(p_compare_from_sha), ''),
    p_compare_to_sha,
    COALESCE(p_pushed_at, now()),
    COALESCE(NULLIF(trim(p_actor_login), ''), 'unknown'),
    NULLIF(trim(p_actor_id), ''),
    COALESCE(NULLIF(trim(p_source), ''), 'unknown'),
    NULLIF(trim(p_model_code), ''),
    NULLIF(trim(p_machine_name), ''),
    COALESCE(p_metadata, '{}'::jsonb)
  )
  ON CONFLICT (push_sha) DO UPDATE SET
    display_version = release_events.display_version,  -- keep existing on idempotent re-run
    updated_at = now(),
    branch = EXCLUDED.branch,
    compare_from_sha = COALESCE(release_events.compare_from_sha, EXCLUDED.compare_from_sha),
    compare_to_sha = EXCLUDED.compare_to_sha,
    pushed_at = EXCLUDED.pushed_at,
    actor_login = EXCLUDED.actor_login,
    actor_id = COALESCE(release_events.actor_id, EXCLUDED.actor_id),
    source = EXCLUDED.source,
    model_code = COALESCE(EXCLUDED.model_code, release_events.model_code),
    machine_name = COALESCE(EXCLUDED.machine_name, release_events.machine_name),
    metadata = COALESCE(release_events.metadata, '{}'::jsonb) || COALESCE(EXCLUDED.metadata, '{}'::jsonb)
  RETURNING * INTO v_event;

  -- Insert commits (only if none exist yet for this release).
  IF jsonb_typeof(COALESCE(p_commits, '[]'::jsonb)) = 'array' THEN
    IF NOT EXISTS (
      SELECT 1 FROM release_event_commits WHERE release_seq = v_event.seq
    ) THEN
      FOR v_commit IN
        SELECT value FROM jsonb_array_elements(COALESCE(p_commits, '[]'::jsonb))
      LOOP
        v_idx := v_idx + 1;
        INSERT INTO release_event_commits (
          release_seq, ordinal, commit_sha, commit_short,
          author_name, author_email, committed_at, message, metadata
        )
        VALUES (
          v_event.seq,
          v_idx,
          COALESCE(v_commit->>'sha', ''),
          COALESCE(v_commit->>'short', left(COALESCE(v_commit->>'sha', ''), 8)),
          NULLIF(v_commit->>'author_name', ''),
          NULLIF(v_commit->>'author_email', ''),
          CASE
            WHEN (v_commit ? 'committed_at') AND length(COALESCE(v_commit->>'committed_at', '')) > 0
              THEN (v_commit->>'committed_at')::timestamptz
            ELSE NULL
          END,
          COALESCE(v_commit->>'message', ''),
          COALESCE(v_commit->'metadata', '{}'::jsonb)
        )
        ON CONFLICT (release_seq, ordinal) DO NOTHING;
      END LOOP;
    END IF;
  END IF;

  RETURN v_event;
END;
$$;
