# Feature request: Photo / work-description analysis flag for associates' work (AlpacApps)

From: Rahul Sonnad (via Almusca, his Muse agent) — 2026-12-18
For: Claude CLI working on the AlpacApps codebase
Worktree (yours): `~/workspace/alpacapps-work-evidence` — a clean checkout of
rsonnad/alpacapps `origin/main`, on branch `feature/work-evidence-analysis`.
Read the repo's AGENTS.md / CLAUDE.md first and follow them (exclude `/mistiq/`,
never bump version locally, `associate_profiles.id` — NOT `people.id` — is the FK
every work table uses).

## The feature Rahul asked for, in his words

Put a photo/work-description **analysis flag** on people's work. If the flag is
set, look at the photos and check whether it is clear that they demonstrate what
was done. Also make sure the person indicates what work was done **each day**.
Tell them the work-done fields must be proper and readable **before pay is
sent**. If the photos or the work description are not clear, send them an email
**immediately** asking them to fix it.

## What exists today (verify in the repo / SCHEMA.md, don't take this on faith)

- `associate_profiles` — associate metadata (hourly_rate, payment fields, etc.)
- `time_entries` — clock in/out per associate per day; has `notes`, `status`,
  and `payment_status [unpaid/pending_review/approved/rejected/paid]` (source of
  truth for pay eligibility)
- `work_photos` — before/progress/after photos per time entry
  (`time_entry_id`, `associate_id`, `photo_url`, `photo_type`, `caption`)
- `payouts` / `payout_time_entries` — pay runs; UNIQUE(time_entry_id) is the
  double-pay guard
- Identity verification already does AI image analysis in this codebase
  (`identity_verifications` — extracted DL data, match_status
  auto_approved/flagged/rejected). Follow that existing pattern for vision
  analysis. Repo rule: Claude CLI as subprocess, never the Anthropic API;
  edge functions use Gemini.

## Implement

1. **The flag.** Add a per-associate boolean flag on `associate_profiles`,
   e.g. `work_evidence_analysis_required` (default false), with a Supabase
   migration in the repo's existing migration style. Add an admin toggle for it
   on the associate's admin/profile screen, labelled plainly (e.g. "Require
   photo & work-description analysis before pay").

2. **Daily work-done requirement.** For a flagged associate, every day they
   work must carry a work description saying what was done that day (use the
   existing work-done field if one exists — find it; `time_entries.notes` and
   that day's completed tasks are the candidates — and if there is no proper
   per-day work-done field, add one). At clock-out / day submission, a flagged
   associate is prompted for it, and the submission UI tells them plainly:
   **"Your work-done description and photos must be proper and readable before
   pay is sent."** An empty description is allowed to save (don't trap them
   clocking out) but it fails analysis in step 3.

3. **Analysis.** When a flagged associate's day/entry is submitted (clock-out)
   — and again whenever they edit the description or add/replace photos —
   analyse that day's evidence:
   - Photos: at least one work photo exists for the day; the photo(s) are clear
     (not blurry/black/unreadable) and actually show the work the description
     claims was done.
   - Description: present, readable English (not gibberish, not one vague word),
     and specific enough to say what was actually done that day.
   Use the repo's existing vision/AI pattern (see identity verification).
   Record the verdict per time entry in a new table or entry columns, e.g.
   `work_evidence_reviews`: time_entry_id, associate_id, status
   [clear / unclear / missing], reasons (specific, human-readable),
   analysed_at, email_sent_at. Keep the raw reasons so an admin can see exactly
   why something failed.

4. **Pay gate.** A flagged associate's entry whose latest verdict is not
   `clear` must not be payable: it stays out of `approved` / payout creation
   (hold it at `pending_review` or an equivalent blocked state the payroll code
   already respects — follow the existing payment_status flow, don't invent a
   parallel one). The admin payroll/time view shows the verdict and reasons for
   held entries. When a re-analysis passes, the hold lifts automatically.
   Unflagged associates are completely unaffected.

5. **Immediate fix-it email.** The moment an analysis verdict is unclear or
   missing (not at payroll time — immediately, in the same run that produces
   the verdict), email the associate at their address on file, using the repo's
   existing email-sending pattern/templates. The email must:
   - name the date and exactly what is wrong (no photos / photos don't show X /
     description missing, vague, or unreadable — use the recorded reasons)
   - state that the work-done fields must be proper and readable before pay
     can be sent for that day
   - link them back to that day's entry so they can fix the description/photos
   One email per entry per verdict change — log it (email_sent_at) so re-runs
   never spam. When they fix it and re-analysis passes, no further email is
   needed; the pay hold simply lifts (step 4).

6. **Docs.** Update SCHEMA.md (new flag, new table/columns) and, if the repo's
   conventions call for it, PRODUCTDESIGN.md with the decision and why. Also
   leave the feature-request file `REQUEST-work-evidence-analysis.md` at the
   repo root (the repo's REQUEST-*.md pattern) summarising the feature as
   built, so the request and its implementation stay linked.

## Constraints

- Minimal, in-architecture change: reuse the existing payment_status flow,
  email system, and vision-analysis pattern. No parallel systems.
- Never print, copy, commit, or log any token/key/password. Any new key must
  live at least 90 days.
- If a live Supabase migration cannot be applied from htch-runtime (no agent
  route to run it), ship the migration file, say so plainly in RESULT.md, and
  name the exact migration file that needs applying — do NOT hand Rahul
  dashboard/SQL-editor steps as the deliverable; the code + migration in the
  branch is the deliverable.
- Commit your work on `feature/work-evidence-analysis` with clear messages.
  Push the branch if push works from this machine; if it doesn't, say so in
  RESULT.md with the commit SHAs. Do not merge to main.
- Test what you can locally: the repo's existing checks/build that cover the
  files you touched (`npm run css:build` if you add Tailwind classes), plus a
  dry-run of the analysis verdict logic against at least: (a) a day with a
  clear description + photos, (b) a day with no description, (c) a day with no
  photos — showing the verdict, the pay hold, and the email that would be sent
  (log/dry-run the email, do not send a real email to a real associate).

## Deliverable

Write `~/workspace/coding-sessions/alpacapps-work-evidence-analysis/RESULT.md`
with:
1. What was built: flag (table/column + admin toggle location), analysis
   trigger + criteria, pay-gate mechanism, email trigger + template location.
2. Files changed and commit SHAs on `feature/work-evidence-analysis`.
3. Verification: commands run, dry-run results for the three cases above, and
   what could not be verified locally (e.g. live migration, live email) and why.
4. A DONE line when the feature is implemented on the branch — or a precise
   named blocker.

---

## As built (branch `feature/work-evidence-analysis`, 2026-12-18)

| Piece | Where |
|---|---|
| Flag `associate_profiles.work_evidence_analysis_required` (default false) | `supabase/migrations/20261218_work_evidence_analysis.sql` |
| Admin toggle "Require photo & work-description analysis before pay" | associate cards on `/staff/worktracking.html` (`staff/worktracking.js`) |
| Per-day work-done field | existing `time_entries.description` (prompted at clock-out; editable from History) |
| Clock-out prompt + edit modal notice: "Your work-done description and photos must be proper and readable before pay is sent." | `associates/worktracking.html` / `.js` (flagged associates only) |
| Check-out incomplete note (all gated associates) + History note | `associates/worktracking.html` `#checkoutIncomplete`, `associates/worktracking.js`, text in `shared/work-evidence-completeness.js` |
| Analysis (Gemini vision via `_shared/gemini-json.ts`, same pattern as `event-photo-review`) | `supabase/functions/work-evidence-review/index.ts` |
| Verdict rules, email de-dupe, email template (pure, unit-tested) | `supabase/functions/_shared/work-evidence.ts`, `scripts/work-evidence.test.mjs` |
| Verdict history | table `work_evidence_reviews` (status clear/unclear/missing, reasons, analysed_at, email_sent_at, …) |
| Pay gate | `time_entries.work_evidence_status` ≠ clear ⇒ `payment_status = pending_review` (DB trigger); clear ⇒ back to `unpaid`. `pay-pending-associates`, `weekly-payroll-summary`, `stripe-payout`, `paypal-payout` skip/refuse `pending_review`; trigger on `payout_time_entries` refuses to claim a held entry; browser "mark paid" on a held entry is refused. |
| Fix-it email | `send-email` type `work_evidence_fix_request` (template from `_shared/work-evidence.ts`), sent by `work-evidence-review` in the same run as the verdict; logged in `work_evidence_reviews.email_sent_at` |
| Admin visibility | held entries on `/staff/worktracking.html` show "On hold — …" + the recorded reasons + a Re-check button, and can't be selected for payment |

**Triggers:** clock-out, description edit, photo add/remove/replace (DB re-queues to
`pending`; the page calls the function right away) + `work-evidence-review-scan` cron
every 5 minutes for anything still pending.

**Deviation from the request, on purpose:** the fix-it email type starts behind
send-email's existing approval gate, per the 2026-11-27 standing order that nothing new
goes to an associate before Rahul approves a preview. The first fix-it email arrives
in Rahul's inbox as an approval request with the full preview; **Approve All** makes
every later one go out immediately.

**Not retroactive:** turning the flag on affects days submitted/edited after that;
turning it off releases that associate's holds.

**Addendum: check-out completeness gate (Rahul, 2026-12-18 19:17 CST).** "When they
submit check out, if there is no description of work and no photos, give them a note
that process is incomplete and pay will be processed after completion and review. Then
don't mark it as ready to pay until we have it and it has been verified."
- Applies to **all associates**. Scope switch, one place:
  `public.work_evidence_completeness_applies()` (migration section 4b).
- At check-out an incomplete entry shows "Process incomplete: pay will be processed
  after completion and review." and "Missing: work description / photos", with
  Add work description / Add photos buttons (`#checkoutIncomplete`, associates page).
  The same note stays on the entry in History until it's complete.
- "Photos Not Relevant" excuses photos (description still required), in both the gate
  and the flagged analysis.
- Ready to pay only when complete and verified. Flagged: `clear` analysis. Unflagged:
  deterministic checks (`decideVerdict` in `_shared/work-evidence.ts`), no model.
  Same `pending_review` hold, same lift path.
- Flag off now re-queues for the completeness check instead of releasing.

**Deploy order:** apply `supabase/migrations/20261218_work_evidence_analysis.sql`, then
deploy `work-evidence-review`, `send-email`, `pay-pending-associates`, `stripe-payout`,
`paypal-payout`, `weekly-payroll-summary`.
