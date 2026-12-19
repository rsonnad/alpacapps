# Feature request: Clock-in location guard + overdue check-out email (AlpacApps)

From: Rahul Sonnad (via Almusca, his Muse agent) — 2026-12-18
For: Claude CLI working on the AlpacApps codebase
Worktree (yours): `~/workspace/alpacapps-clockin-guards` — a clean checkout of
rsonnad/alpacapps `origin/main`, on branch
`feature/clockin-location-and-overdue-checkout`.
Read the repo's AGENTS.md / CLAUDE.md first and follow them (exclude `/mistiq/`,
never bump version locally, `associate_profiles.id` — NOT `people.id` — is the FK
every work table uses).

A separate session is building a work-evidence analysis feature on another
branch/worktree from the same base. Do not touch that work; if both branches
later conflict in a shared file (SCHEMA.md, the time-clock UI), keep your change
minimal and note the likely conflict point in RESULT.md.

## The features Rahul asked for, in his words

1. Send the associate an email if they go **more than 8 hours without
   checking out**.
2. Send the associate an email **if they check in when they are not at the
   property**.
3. **We should not let them check in unless we can get a location. Keep asking
   for the location permission.**

## What exists today (verify in the repo / SCHEMA.md, don't take this on faith)

- `time_entries` — clock in/out per associate (`associate_id`, `space_id`,
  `clock_in`, `clock_out`, `duration_minutes`, `is_manual` / `manual_reason`,
  `notes`, `latitude`, `longitude`, `status [active/completed/paid]`,
  `payment_status`). An open entry is `clock_out IS NULL`.
- `spaces` — the units/property spaces an entry is clocked into (`space_id`).
- `parcels` / `structures` — PostGIS property geometry (`boundary_geom`,
  footprint geoms) — the candidate authoritative source for where "the
  property" is.
- Reminder-email precedent exists: `associate_profiles.monthly_min_hours`
  drives a monthly-hours-reminder, and email templates are seeded in
  `scripts/seed-*.sql`. Follow the repo's existing scheduled-job + email
  patterns, wherever they live — find them, don't invent a parallel system.

## Implement

1. **No location, no check-in.** In the associate time-clock check-in flow:
   - Request device geolocation before creating the entry. If permission is
     denied, unavailable, or times out, do **not** create the `time_entry`.
   - Show a plain message: location is required to check in, and how to allow
     it. **Keep asking**: every check-in attempt re-requests the permission —
     no "skip", no one-time dismissal, no associate-facing bypass or override.
   - On success, store `latitude` / `longitude` on the entry as the flow does
     today (add accuracy if the schema work is trivial).
   - Leave the existing admin manual-entry path (`is_manual` +
     `manual_reason`) exactly as it is — that is the admin route, not an
     associate bypass.

2. **Off-property check-in email + flag.** When a check-in's stored location
   falls outside the property:
   - Determine "the property" from an authoritative source in the repo: the
     parcel boundary for the entry's space if one is resolvable
     (`parcels.boundary_geom`, point-in-polygon or within a small buffer),
     otherwise a single, visible property geofence configuration (centre +
     radius) in one named place in the code/config — never guessed coordinates
     scattered in the UI code. State in RESULT.md which source you used and
     the exact radius/buffer.
   - Still allow the check-in (Rahul asked for an email, not a block — the
     block is only for *no location*), but immediately email the associate:
     they checked in at <time> for <space>, their location does not show them
     at the property, and ask them to go to the property / check in again from
     there and reply if the location was wrong.
   - Flag the entry for admins (a column or status the admin time view shows,
     e.g. `location_flag = 'off_property'` + the recorded distance), so it is
     visible without reading email.
   - Use the repo's existing email pattern/templates. One email per check-in
     entry; log that it was sent so re-runs never re-send.

3. **Overdue check-out email (8 hours).** A scheduled check in the repo's
   existing scheduled-job pattern, running often enough to be timely (every
   15–30 minutes; state the cadence you installed):
   - Find open entries (`clock_out IS NULL`) where now − `clock_in` > 8 hours.
   - Email the associate immediately when an entry crosses that line: you
     clocked in at <time> for <space> and are still clocked in after 8 hours —
     please check out now if you have finished, with a link to the time clock.
   - Do **not** auto-clock them out; Rahul asked for an email only.
   - Exactly one overdue email per entry: record it on the entry (e.g.
     `overdue_checkout_email_sent_at`) in a migration in the repo's existing
     style, and have the check respect it. If you believe a daily repeat while
     still open is warranted, implement one-per-24h maximum and say so in
     RESULT.md — never more often.
   - Skip `is_manual` entries if that is what the existing reminder patterns
     do; either way, state the choice in RESULT.md.

4. **Docs.** Update SCHEMA.md (new columns / flag / job) and leave
   `REQUEST-clockin-location-and-overdue-checkout.md` at the repo root (the
   repo's REQUEST-*.md pattern, seeded in your worktree) summarising the
   features as built.

## Constraints

- Minimal, in-architecture change: reuse the existing email system, scheduled
  jobs, and `time_entries` flow. No parallel systems.
- Never print, copy, commit, or log any token/key/password. Any new key must
  live at least 90 days.
- If a live Supabase migration or scheduled job cannot be applied/installed
  from htch-runtime, ship the migration/job code in the branch, say so plainly
  in RESULT.md, and name the exact files — do NOT hand Rahul dashboard steps
  as the deliverable; the code in the branch is the deliverable.
- Commit on `feature/clockin-location-and-overdue-checkout` with clear
  messages. Push the branch if push works from this machine; if not, say so
  in RESULT.md with the commit SHAs. Do not merge to main.
- Test what you can locally, with dry runs only — never send a real email to a
  real associate and never create real time entries for real people:
  (a) check-in with location denied → no entry created, permission re-asked;
  (b) check-in with a location clearly off-property → entry created, flagged,
  email rendered/logged in dry-run;
  (c) check-in on-property → entry created, no flag, no email;
  (d) an open entry at 8h01m → exactly one overdue email in dry-run, and a
  second run sends none.

## Deliverable

Write `~/workspace/coding-sessions/alpacapps-clockin-guards/RESULT.md` with:
1. What was built: the no-location check-in block (where, how re-asking
   works), the property source + radius/buffer used, the off-property flag +
   email, the overdue job (cadence, where it runs, one-email guard).
2. Files changed and commit SHAs on the branch.
3. Verification: the four dry-run cases above with results, and what could
   not be verified locally (live migration, live job, live email) and why.
4. A DONE line when implemented on the branch — or a precise named blocker.

---

## As built (2026-12-18, branch `feature/clockin-location-and-overdue-checkout`)

1. **No location, no check-in.** `associates/worktracking.js` `handleClockIn()` calls
   `requireClockInLocation()` (`shared/clockin-location.js`), which asks for a fresh fix
   (`maximumAge: 0`, 15 s timeout) on every Clock In tap. If permission is denied, no
   location is available, or it times out, no entry is created and a red notice says
   "Location is required to clock in", with device-specific steps to allow it and an
   "Allow location & clock in" button. There is no skip or dismissal.
   `hoursService.clockIn()` refuses to insert without lat/lng. The DB trigger
   `trg_time_entries_clock_in_location` rejects any live insert (`clock_out IS NULL`)
   without a location, on every path. Manual entries are unchanged.
   Accuracy is stored in `clock_in_accuracy_m`.
2. **Off-property flag + email.** The same trigger measures the distance from the
   clock-in point to `parcels.boundary_geom` (parcel id 1) and applies a **50 m buffer**.
   Both values are set in `public.time_clock_geofence()`. Outside the buffer, the entry
   is flagged `location_flag='off_property'` and `clock_in_distance_m` is stored. An
   AFTER INSERT trigger then calls `time-clock-guards` via `cron_post` (pg_net, after
   commit), which emails the associate once (`off_property_email_sent_at`). Remote/Virtual
   clock-ins are flagged `remote` and spaces at another address are flagged
   `other_property`; neither is emailed. Staff → Work Tracking shows the flag badge and
   the distance.
3. **8-hour overdue email.** `supabase/functions/time-clock-guards` runs every 15 min
   (pg_cron job `time-clock-guards`). Each open entry gets one email after 8 h, guarded
   by a claim on `overdue_checkout_email_sent_at`. There is no repeat and no auto
   clock-out. Manual and hidden entries are skipped.
4. **Docs.** SCHEMA.md, KEY-FILES.md and PRODUCTDESIGN.md are updated.
   Migration: `supabase/migrations/20261218_clockin_location_guards.sql`.
