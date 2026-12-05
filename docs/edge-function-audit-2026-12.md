# Edge function audit, December 2026

Audit date: 2026-12-03. The audit itself was read-only.

## Update, 2026-12-03

With the owner's approval, 10 functions were deleted from the project: `pai-api`, `alpaca-ai`, `twilio-webhook`, `inquiry-reply-webhook`, `langbang-pregen-sentences`, `release-info`, `enm-quiz-ai`, `enm-quiz-invite`, `langbang-pregen-audio`, `stripe-connect-link`. That is all of Tier A, plus `release-info` and `stripe-connect-link` from Tier B. **90 functions remain deployed.** Their folders and listings were removed from the repo. The counts below describe the state before the deletion; deleted rows are marked.

## Bottom line

- **100 functions are deployed**, and a new deploy on 2026-12-03 failed with `402 function.max_count`.
- **Tier A: 8 slots, low risk.** No caller, zero calls in 31 days, and retired or superseded.
- **Tier B: 10 more.** No real caller in code, but something outside the repo could still depend on a few of them.
- **Tier C: 7 more.** Still wired to a page, but the feature looks finished or never launched.
- **A + B + C = 25 slots.** Merges (below) could free about 20 more without removing features.
- **Two slots are already spoken for.** `event-request-agent` (called by `rentals/hostevent`, answers 404) and `tesla-oauth-start` (invoked by `residents/profile.js`) are in the repo but not deployed. Tier A therefore nets **6** spare slots.

Every deletion, in every tier, needs the owner's yes.

## Deletions to approve

### Tier A: recommended
`pai-api`, `alpaca-ai`, `twilio-webhook`, `enm-quiz-ai`, `enm-quiz-invite`, `langbang-pregen-sentences`, `langbang-pregen-audio`, `inquiry-reply-webhook`

Before approving, confirm:
- The exported ENM quiz is not hosted somewhere else still using these two functions (its export notes allow that).
- No old LangBang install still needs on-demand audio from Supabase.

### Tier B: no real caller
`release-info`, `share-space`, `stripe-connect-link`, `ical`, `paypal-checkout`, `record-payment`, `resolve-payment`, `alexa-room-control`, `reprocess-pai-email`, `event-staff-notify`

What could break: old share links (`share-space`), old emailed onboarding links (`stripe-connect-link`), an external calendar that polls less than monthly (`ical`), an external agent that records payments (`record-payment`), an Alexa skill (`alexa-room-control`).

### Tier C: retired or one-off features
`lesson-nav`, `showpolish`, `jacket-comment`, `get-ninja-rsvp-status`, `generate-whispers`, `whatsapp-webhook`, `send-whatsapp`

Remove or edit the calling page at the same time.

### Further product decisions (not counted above)
- Retire Square (3), PayPal (`paypal-payout`, `paypal-webhook`), voice/Vapi (2), Nest (2), the guestbook kiosk (1).

## Merge candidates (redundant)

| Merge | Into | Slots freed |
|---|---|---|
| apply-page-digest, inquiry-digest, pending-approvals-digest | one daily digest | 2 |
| audit-email-compliance, storage-usage-watchdog, gemini-cost-sync, stripe-balance-monitor | one ops monitor | 3 |
| anova-, glowforge-, printer-, lg-, govee-control | one device control | 4 |
| event-deposit-refund, event-host-onboard, event-photo-review, event-intake-voice | one event-hosting function (also a home for event-request-agent) | 3 |
| deposit-deadline-check, event-payment-reminder | payment-overdue-check | 2 |
| monthly-hours-reminder | weekly-schedule-report | 1 |
| payroll-overdue-check | weekly-payroll-summary | 1 |
| nest-token-refresh | nest-control | 1 |
| vapi-webhook | vapi-server | 1 |
| send-vehicle-rental-signing | process-signature | 1 |
| edit-email-template | approve-email | 1 |

A merge is also a redeploy, so it ships any repo changes still pending for the functions involved. Public URLs change when a function is merged, so move callers, cron jobs and external webhooks in the same change. Merging payroll or payment jobs carries more risk than the slot is worth unless slots run out.

## Broken, found along the way

These are not unused; they are failing. See their rows: `nest-control`, `nest-token-refresh`, `tesla-battery-reminder`, `error-report`, `event-notify`, `vapi-server`, `get-ninja-rsvp-status`. High 401 counts on `send-email` and `alpaca-pai` also deserve a look. `event-request-agent` (not deployed) answers 404 to the host-an-event page.

## Repo versus deployed

- **Deployed, not in `supabase/functions/`:** `alpaca-ai`, `enm-quiz-ai`, `enm-quiz-invite`, `inquiry-reply-webhook`, `langbang-pregen-sentences`, `marketing-track`, `pai-api`, `twilio-webhook`. Keep `marketing-track` (source lives in the Sponic Garden repo). Save a copy of any other bundle before deleting it.
- **In the repo, not deployed:** `contact-form`, `event-request-agent`, `generate-1099-data`, `mistiq-form`, `tesla-oauth-start`. `generate-1099-data` and `contact-form` have no code caller. `mistiq-form` is outside this audit.
- After deleting, also remove the folder and update `staff/inventory.js`, `feature-manifest.json`, `api/index.html` and any cron job.

## Method and limits

- Deployed list: Supabase Management API.
- Callers: repo-wide search (HTML, JS, TypeScript, native apps, workers, migrations), live `cron.job`, database functions and triggers, URLs stored in config-like tables, and a spot check of sibling repos on the audit machine (Sponic, LangBang, finleg, ENM quiz export). Inventory and documentation listings were not counted as callers.
- Usage: Management API `analytics/endpoints/logs`, `function_edge_logs`, 31 one-day windows ending 2026-12-03. `OPTIONS` preflights are excluded. "ok" means 2xx or 3xx. Counts include scanners and our own test calls. High-frequency cron counts agree closely with `cron.job_run_details`, so the window looks complete.
- Behaviour notes come from repo source; many deployed copies are older than the repo, so compare before relying on them.
- Limits: 31 days cannot show monthly-or-rarer use (tax forms, refunds, seasonal events). External dashboards (Stripe, Square, PayPal, Telnyx, Vapi, Meta, Resend, Alexa) were not inspected; webhook verdicts rest on traffic and repo docs. Other machines' scripts were not searched.

## All 100 functions

| Function | In repo | Callers | Cron | Calls, 31 days | Verdict | Evidence | Suggested action |
|---|---|---|---|---|---|---|---|
| `alpaca-ai` | **no** | none | — | 0 | unused (low risk) | Not in repo. Predecessor of alpaca-pai | **deleted 2026-12-03** |
| `enm-quiz-ai` | **no** | none | — | 0 | unused (low risk) | Quiz page and sources removed in 41f7f60a3e, which says deployed functions are cleaned up separately | **deleted 2026-12-03** |
| `enm-quiz-invite` | **no** | none | — | 0 | unused (low risk) | Same as enm-quiz-ai; no quiz sessions or leads recorded | **deleted 2026-12-03** |
| `inquiry-reply-webhook` | **no** | none | — | 0 | unused (low risk) | Not in repo. Reply-by-email handler; nothing generates or routes reply addresses to it | **deleted 2026-12-03** |
| `langbang-pregen-audio` | yes | comments in LangBang app only | — | 0 | unused (low risk) | LangBang app now posts to its Cloudflare Worker | **deleted 2026-12-03** |
| `langbang-pregen-sentences` | **no** | none | — | 0 | unused (low risk) | Not in this repo. LangBang's trigger script is disabled as legacy; app moved to a Cloudflare Worker | **deleted 2026-12-03** |
| `pai-api` | **no** | none | — | 0 | unused (low risk) | Not in repo. PRODUCTDESIGN.md records it as removed (dead proxy) | **deleted 2026-12-03** |
| `twilio-webhook` | **no** | none | — | 0 | unused (low risk) | Not in repo. SMS moved to Telnyx 2026-02 | **deleted 2026-12-03** |
| `alexa-room-control` | yes | inventory list only (external Alexa skill?) | — | 0 | no real caller | Zero hits | delete (B) if the Alexa skill is gone |
| `event-staff-notify` | yes | one past event's agreement page | — | 0 | no real caller | Event was 2026-03; zero hits | delete (B) |
| `ical` | yes | none in code (external calendars) | — | 0 | no real caller | No calendar polled it in 31 days; static .ics files exist under rentals/ical/ | delete (B) |
| `paypal-checkout` | yes | feature manifest only | — | 1 (0 ok), last 11-25 | no real caller | No page calls it; paypal_payments table is empty. 1 scanner hit | delete (B) |
| `record-payment` | yes | docs only (was OpenClaw) | — | 2 (0 ok), last 12-02 | no real caller | Only unauthenticated probes in 31 days | delete (B), or merge with resolve-payment |
| `release-info` | yes | docs/inventory lists only | — | 0 | no real caller | No code calls it | **deleted 2026-12-03** |
| `reprocess-pai-email` | yes | scripts/reprocess-pai-email.js (manual) | — | 0 | no real caller | One-off ops tool, zero hits | delete (B); redeploy if needed |
| `resolve-payment` | yes | docs only | — | 2 (0 ok), last 12-02 | no real caller | Admin action with no UI caller; only probes | delete (B) |
| `share-space` | yes | legacy share links | — | 2 (2 ok), last 12-01 | no real caller | Only serves old share links; the rentals-og Worker replaced it. 2 hits (curl, link preview). The deployed copy is older than the repo's redirect | delete (B); old links stop working |
| `stripe-connect-link` | yes | docs/inventory lists only | — | 0 | no real caller | Nothing in code or checked config tables builds its URL; onboarding links come from stripe-connect-onboard | **deleted 2026-12-03** |
| `generate-whispers` | yes | residents/lifeofpaiadmin.js | — | 0 | retired / one-off | Whisper config inactive; last whisper 2026-02 | delete (C) |
| `get-ninja-rsvp-status` | yes | rahulio/pages/ninja.html | — | 19 (0 ok), last 12-03 | retired / one-off | All 19 calls returned 401, so the page feature does not work | delete (C), or fix |
| `jacket-comment` | yes | one one-off public page | — | 0 | retired / one-off | Zero hits | delete (C) if that page is closed |
| `lesson-nav` | yes | polish/ lesson page (voice tutor) | — | 0 | retired / one-off | One-off lesson; zero hits | delete (C) with its page hook |
| `send-whatsapp` | yes | shared/whatsapp-service.js, staff/sms-messages.js | — | 0 | retired / one-off | Test mode; zero hits | delete (C) with whatsapp-webhook |
| `showpolish` | yes | rahulio/pages/showpolish.html (listens for it) | — | 0 | retired / one-off | One-off; zero hits | delete (C) |
| `whatsapp-webhook` | yes | Meta webhook | — | 0 | retired / one-off | Config still in test mode; zero hits | delete (C) if WhatsApp is not planned |
| `error-report` | yes | shared/error-logger.js, rentals/app.js | — | 70 (0 ok), last 12-03 | broken | All 70 browser calls returned 401 | fix (error reports are being lost) |
| `event-notify` | yes | DB trigger on time_entries | — | 0 | broken | Trigger exits early: app.settings URL/key are unset. 2 active subscriptions get nothing | fix trigger, or drop trigger and delete |
| `nest-control` | yes | devices UI, alpaca-pai, cron | every 15 min | 2,974 (0 ok), last 12-03 | broken | Every scheduled run returns 401 (Nest not authorized) | fix OAuth, or retire Nest (2 slots + 2 crons) |
| `nest-token-refresh` | yes | cron | every 2 days | 16 (0 ok), last 12-03 | broken | Every run returns 400 | fix; merge into nest-control |
| `tesla-battery-reminder` | yes | cron | daily | 31 (0 ok), last 12-03 | broken | Returns 500 every day | fix, or delete with its cron |
| `vapi-server` | yes | staff/voice.js, Vapi | — | 3 (0 ok), last 11-02 | broken | Only 3 calls, all 401; voice_calls table is empty | fix, or retire voice (2 slots) |
| `anova-control` | yes | shared/services/oven-data.js, alpaca-pai | — | 0 | wired, idle | Oven row last updated 2026-03 | merge: device-control |
| `approve-email` | yes | emailed approval links, send-email, digest | — | 0 | wired, idle | Zero hits | keep |
| `confirm-deposit-payment` | yes | emailed link from resend-inbound-webhook | — | 0 | wired, idle | Deposit confirmations exist; link not clicked in window | keep |
| `create-payment-link` | yes | alpaca-pai | — | 0 | wired, idle | Zero hits | keep, or merge into process-stripe-payment |
| `edit-email-template` | yes | admin/templates.js | — | 0 | wired, idle | Zero hits | merge into approve-email |
| `generate-daily-fact` | yes | hall kiosk, TV, admin/settings.js | — | 0 | wired, idle | Zero hits (kiosk may be off) | keep if kiosk is alive |
| `glowforge-control` | yes | shared/services/glowforge-data.js | — | 0 | wired, idle | Zero hits | merge: device-control |
| `govee-control` | yes | devices/lighting.js, alexa-room-control, spirit-whisper-worker | — | 0 | wired, idle | Zero hits | merge: device-control |
| `guestbook-upload` | yes | hall kiosk | — | 0 | wired, idle | Last entry 2026-03; zero hits | delete if guestbook kiosk is retired |
| `home-assistant-control` | yes | devices/lighting.js, alpaca-pai | — | 0 | wired, idle | Zero hits | keep |
| `lg-control` | yes | devices/appliances.js, laundry-data.js, alpaca-pai | — | 0 | wired, idle | Zero hits | merge: device-control |
| `pai-photo-analyze` | yes | associates/worktracking.js | — | 0 | wired, idle | Zero hits | keep |
| `paypal-payout` | yes | shared/payout-service.js | — | 19 (0 ok), last 12-01 | wired, idle | Only 401/403 probes; recent payouts are all Stripe | owner: retire PayPal? (with paypal-webhook) |
| `paypal-webhook` | yes | PayPal | — | — | wired, idle | No vendor deliveries in window | owner: retire with paypal-payout |
| `printer-control` | yes | shared/services/printer-data.js | — | 0 | wired, idle | Zero hits | merge: device-control |
| `process-square-payment` | yes | rentals/apply, rentals/hostevent, square-service.js | — | 0 | wired, idle | Last Square payment 2026-04 | owner: retire Square? (3 functions) |
| `process-stripe-payment` | yes | pay/, shared/stripe-service.js | — | 0 | wired, idle | Last Stripe payment row 2026-08 | keep (core payments) |
| `refund-square-payment` | yes | shared/accounting-service.js | — | 1 (0 ok), last 11-25 | wired, idle | 1 probe | retire with Square, if retired |
| `regenerate-ical` | yes | shared/rental-service.js | — | 0 | wired, idle | Zero hits | keep; check which .ics folder it should write |
| `square-webhook` | yes | Square | — | — | wired, idle | No vendor deliveries in window | retire with Square, if retired |
| `stripe-connect-onboard` | yes | payout-service, eventcleaning, approve-email | — | 0 | wired, idle | Last logged use 2026-10 | keep |
| `stripe-payout` | yes | shared/payout-service.js, approve-email | — | 0 | wired, idle | Auto payroll calls Stripe directly from pay-pending-associates, not this | keep (manual payouts) |
| `stripe-webhook` | yes | Stripe | — | 2 (0 ok), last 12-01 | wired, idle | Only 2 probe hits (400); no Stripe delivery seen | keep; check the webhook is still registered in Stripe |
| `tesla-command` | yes | devices/cars.js, alpaca-pai, auth callback | — | 0 | wired, idle | Zero hits (vehicle polling is a separate worker) | keep |
| `vapi-webhook` | yes | staff/voice.js, Vapi | — | 0 | wired, idle | Zero hits; handles different Vapi messages than vapi-server | merge into vapi-server, or retire voice |
| `verify-identity` | yes | rentals/verify.html, signing page | — | 0 | wired, idle | Last identity check logged 2026-10 | keep |
| `w9-submit` | yes | rentals/w9.html | — | 0 | wired, idle | Last W-9 2026-10 | keep (seasonal) |
| `airbnb-sync` | yes | cron, staff/rentals.js | hourly | 708 (708 ok), last 12-03 | in use | Cron | keep |
| `alpaca-pai` | yes | resident widget, Discord bot, other functions | — | 35 (1 ok), last 12-03 | in use | 34 of 35 calls returned 401: worth checking | keep; investigate 401s |
| `api` | yes | many pages and workers | — | 110 (94 ok), last 12-03 | in use | Traffic from scripts, functions, pages | keep |
| `apply-page-digest` | yes | cron | daily | 31 (31 ok), last 12-03 | in use | Cron | merge: daily-digest |
| `archival-document` | yes | signed-PDF archiver | — | 8 (8 ok), last 12-02 | in use | Real GETs | keep |
| `ask-question` | yes | shared/chat-widget.js (contact, apply, hostevent, FAQ) | — | 1 (1 ok), last 11-04 | in use | 1 call | keep (PRODUCTDESIGN keeps it separate) |
| `associate-reimbursement-worker` | yes | cron via DB function | every min + 3 daily | 12,590 (12,589 ok), last 12-03 | in use | Cron | keep |
| `audit-email-compliance` | yes | cron | weekly | 4 (4 ok), last 11-30 | in use | Cron | merge: ops-monitor |
| `bot-feedback` | yes | cloudflare/bot-feedback worker | — | 2 (0 ok), last 12-01 | in use | 2 browser hits, no successful one | keep (new) |
| `deposit-deadline-check` | yes | cron | hourly | 743 (743 ok), last 12-03 | in use | Cron | merge into payment-overdue-check |
| `event-deposit-refund` | yes | staff/event-cleaning-tab.js | — | 4 (1 ok), last 11-04 | in use | New 2026-11 | merge: event-hosting |
| `event-host-onboard` | yes | staff/event-cleaning-tab.js | — | 1 (1 ok), last 11-04 | in use | New 2026-11 | merge: event-hosting |
| `event-intake-voice` | yes | rentals/hostevent | — | 37 (6 ok), last 11-30 | in use | New 2026-11; 6 successful POSTs | merge: event-hosting |
| `event-payment-reminder` | yes | cron | daily | 31 (31 ok), last 12-03 | in use | Cron | merge into payment-overdue-check |
| `event-photo-review` | yes | event cleaning pages | — | 2 (2 ok), last 11-04 | in use | New 2026-11 | merge: event-hosting |
| `gemini-cost-sync` | yes | cron, admin/usage.js | daily | 32 (31 ok), last 12-03 | in use | Cron | merge: ops-monitor |
| `gemini-weather` | yes | rahulio weather-alert page | — | 7 (7 ok), last 11-30 | in use | 7 calls, mostly a search crawler | keep, or delete with the page |
| `get-signing-document` | yes | signing page, native-signing-service | — | 15 (14 ok), last 11-25 | in use | Real use | keep |
| `inquiry-digest` | yes | cron | daily | 31 (31 ok), last 12-03 | in use | Cron | merge: daily-digest |
| `marketing-track` | **no** | **Sponic Garden** site (other repo) | — | 1,074 (1,071 ok), last 12-03 | in use | Heavy real traffic. Source is not in this repo | keep; do not delete |
| `mistiq-apply` | yes | mistiq (outside AlpacApps scope) | — | 25 (22 ok), last 11-25 | in use | Traffic seen | not assessed |
| `monthly-hours-reminder` | yes | cron | Fridays (month-end job) | 8 (8 ok), last 11-27 | in use | Cron | merge into weekly-schedule-report |
| `pay-pending-associates` | yes | cron, payroll-overdue-check | 3 jobs, daily | 93 (93 ok), last 12-03 | in use | Payroll | keep |
| `payment-overdue-check` | yes | cron (2 jobs) | 2 jobs, daily | 49 (40 ok), last 12-03 | in use | Cron; some 401s | keep (merge target) |
| `payroll-overdue-check` | yes | cron | daily | 30 (30 ok), last 12-03 | in use | Cron | merge into weekly-payroll-summary |
| `pending-approvals-digest` | yes | cron | daily | 31 (31 ok), last 12-03 | in use | Cron | merge: daily-digest |
| `process-signature` | yes | signing and cosign pages, archiver | — | 48 (41 ok), last 12-02 | in use | Real use | keep |
| `resend-inbound-webhook` | yes | Resend | — | 32 (30 ok), last 12-03 | in use | Real Resend deliveries | keep |
| `run-nightly-tests` | yes | cron, admin/test-suite.js | daily | 30 (30 ok), last 12-03 | in use | Cron | owner: keep nightly tests? |
| `send-email` | yes | most of the system | — | 276 (94 ok), last 12-03 | in use | Heavy use. 180 browser/function POSTs returned 401: worth checking | keep; investigate 401s |
| `send-onboarding-email` | yes | cron | hourly | 741 (741 ok), last 12-03 | in use | Cron | keep |
| `send-sms` | yes | sms-service, alpaca-pai, api, camera poller | — | 1 (0 ok), last 11-06 | in use | 1 call (409) in window; latest SMS row 2026-11-16 | keep |
| `send-vehicle-rental-signing` | yes | shared/native-signing-service.js | — | 2 (2 ok), last 11-25 | in use | 2 calls | merge into process-signature |
| `sonos-control` | yes | cron, devices UI, workers | every 15 min | 2,980 (2,977 ok), last 12-03 | in use | Cron and phones | keep |
| `storage-usage-watchdog` | yes | cron | weekly | 4 (4 ok), last 11-30 | in use | Cron | merge: ops-monitor |
| `stripe-balance-monitor` | yes | cron | daily | 30 (29 ok), last 12-02 | in use | Cron | merge: ops-monitor |
| `submit-rental-inquiry` | yes | rentals/apply | — | 7 (7 ok), last 11-20 | in use | Real submissions | keep |
| `telnyx-webhook` | yes | Telnyx | — | 3 (2 ok), last 11-16 | in use | Real Telnyx deliveries | keep |
| `vehicle-rental-intake` | yes | rentals/car | — | 10 (8 ok), last 11-05 | in use | Real use | keep |
| `weekly-payroll-summary` | yes | cron | weekly | 4 (4 ok), last 11-30 | in use | Cron | keep |
| `weekly-schedule-report` | yes | cron, change notifier | weekly | 5 (5 ok), last 12-03 | in use | Cron | keep |
| `work-photo-reminder` | yes | cron, worktracking.js | every 15 min | 1,547 (1,534 ok), last 12-03 | in use | Cron | keep |
