# Product Design Decisions

## Sonos reliability monitoring, December 12, 2026

**Decision** — Keep a short local playback timeline alongside 15-minute network samples. Report playing groups by coordinator and separate the silent Garage Bridge only when it is confirmed idle and alone.

**Why** — Group membership persists while paused. A high retry rate on an unused player can hide a problem in a listening room. A stationary playback clock is a reason to investigate, and cannot establish whether anyone heard silence.

## New Cedar Creek agreements and public waiver, November 24, 2026

**Decision** — Retain the packet shown at issuance and collect a property waiver with each new Texas agreement. Visitors can also sign individually at /waiver/ with their name, email and phone. Record partial receipts, require allocation before pursuing rent and keep formal notice decisions with staff.

**Why** — Landlord and tenant need the same executed terms, evidence of assent and an auditable balance. A complaint, payment reminder or historical flood map alone does not establish a breach, service of legal notice or current map status.


This document captures the **why** behind how AlpacApps has been built. It covers financial reasoning, user experience philosophy, business model choices, and design tradeoffs that go beyond pure technical architecture. Read this alongside `ARCHITECTURE.md` (system components) and `CLAUDE.md` (conventions and schemas) to understand the full picture.

---

## 1. What AlpacApps Is

AlpacApps is a property management system built for **AlpacApps Residency** (a co-living property in Cedar Creek, TX). It handles spaces, tenants, bookings, payments, smart home control, and an AI concierge (PAI).

The product was purpose-built for one property. Multi-tenancy is a future consideration (see `docs/MULTI_TENANCY_EFFORT_ASSESSMENT.md`) but every decision today optimizes for the single-property experience first.

---

## 2. Design Principles

### Infra guide agent choice (2026-10-30)

**Decision:** Prefer Cursor with Grok 4.7, retain Claude Code/Codex, and replace Zed with OpenCode for minimal spending. Document optional Grok Bot webhook routines and store their credentials in project-specific Bitwarden items.

**Why:** Offer a clear preferred editor while preserving familiar subscription tools and a free-tool path with explicit model usage costs. Review this release with GLM 5.3 Flash; that review choice does not change the guide recommendation.


### Supply-chain isolation (2026-10-22)

**Decision:** Build dependencies on a read-only GitHub-hosted runner with lifecycle
scripts disabled. Move only three allowlisted generated assets into a fresh
release job; deploy Pages in a third job. Pin actions to commit SHAs, enforce
lockfile registry/integrity checks, audit on PRs and weekly, and open dependency
update PRs through Dependabot. Document exact existing high advisories with an
expiring exception; never exempt a critical advisory.

**Why:** A dependency or build tool must not inherit the Supabase service role,
a repository write token, or Pages deployment identity. The exact source built
must be the one released. Existing dependency debt stays visible without hiding
new advisories or shipping an untested browser-tool major upgrade.


### Alpuca agent message inbox (2026-10-15)

**Decision:** Accept Grokbot / Prima Donna messages through a bearer-authenticated
Cloudflare tunnel endpoint backed by a durable local queue and a dedicated Codex
App Server conversation on Alpuca. External messages enter as tool output and
cannot authorize command execution. Replies are retrieved through authenticated
receipt URLs. Keep the existing desktop chat separate.

**Why:** Agent updates need a reliable return channel without depending on the
currently failing Tailscale TCP route. A dedicated inbox preserves context,
supports idempotent retries, and keeps external agent content from impersonating
human requests. An isolated configuration disables tools and integrations;
public callers cannot select arbitrary threads, models, workspaces or callbacks.
The local Codex subscription login supplies inference and SQLite records usage.

**Desktop orchestration extension (2026-10-15):** Grokbot may submit explicitly
authenticated desktop jobs through a separate task endpoint and credential.
A human-started local desktop chat pulls these jobs through a local MCP receiver
and performs them with its normal computer-use tools. Ordinary notifications
remain tool-free. Jobs serialize use of the desktop, record approval blockers,
and are not silently replayed after interruption.

**Why:** The owner wants Grokbot to orchestrate application work on Alpuca, while
the first bridge only supported message replies. The installed desktop app's
private messaging interface did not respond to probes, and computer use blocks
controlling ChatGPT's own UI. A supported local MCP receiver lets the actual
desktop agent accept delegated tasks without UI injection or bypassing its
approvals. A one-time human startup prompt establishes the delegation. Long
polling avoids repeated model inference while the worker is idle.


### 2.0 Standalone Explainer Pages

**Decision:** Standalone explanatory artifacts can live as static pages under `docs/` when the goal is to publish a durable visual or analytical reference.

**Why:**
- **Immediate review and sharing.** A single HTML page can be opened locally, pushed to GitHub Pages, and linked directly without adding app navigation or database dependencies.
- **Source transparency.** Footnotes, disclaimers, and direct source links can sit in the artifact itself, which is important for public-facing explainers that mix a speaker's claims with current-source corrections.
- **Low operational risk.** These pages do not touch resident, payment, device-control, or admin workflows.

### 2.0.1 Rahulio AI Import Bridges Adapt Existing APIs

**Decision:** Rahulio AI helper endpoints should act as narrow adapters around existing systems instead of changing the source APIs. The song lyrics endpoint exposes clean read-only phrase data, while the add-phrases bridge translates limited-client requests into the existing LangBang Agent API with `atomic:true`.

**Why:**
- **Stable source of truth.** Capable clients can keep using LangBang's authenticated `/v1/agent/phrases` endpoint directly, so the Worker does not fork content behavior or language-pair rules.
- **Limited-client compatibility.** Tools that cannot securely manage the LangBang agent token can call a simpler Rahulio route while the Worker injects the secret server-side.
- **Small blast radius.** The Worker only handles Rahulio song/phrase import needs and can be secured, rate-limited, or removed without changing LangBangML.

### 2.1 No Framework, No Build Step

**Decision:** Vanilla HTML/CSS/JavaScript. No React, Vue, or Angular. No webpack, vite, or bundler.

**Why:**
- **Instant deployment.** Push to GitHub Pages and it's live. No CI build pipeline (other than version bumping and Tailwind compilation). This matters because the property needs fast iteration — fix a bug, push, done.
- **AI-friendly codebase.** Autonomous agents (Bug Scout, Feature Builder) can read, understand, and modify plain HTML/JS files without navigating framework abstractions, JSX compilation, or module resolution complexity.
- **Low maintenance.** No dependency upgrades breaking the build. No node_modules security advisories on the frontend. The only npm dependency is Tailwind CSS for utility classes.
- **Accessibility of contribution.** Anyone who knows basic web development can understand and modify the code.

**Tradeoff accepted:** More boilerplate per page. Shared behavior is handled via module imports (`shared/*.js`) rather than components. This is acceptable at the current scale (~54 pages).

### 2.2 Supabase as the Entire Backend

**Decision:** No custom server. Supabase provides database, auth, storage, and edge functions. All client logic runs in the browser.

**Why:**
- **Zero server ops.** No EC2, no containers, no scaling concerns for the web app itself.
- **Cost.** Supabase free tier covers most needs. Even on paid plans, it's cheaper than running a backend server for a single-property system.
- **Edge functions for sensitive logic.** Anything requiring server-side secrets (API keys, webhooks, payment processing) runs as Supabase Edge Functions (Deno). This keeps the architecture serverless without needing a separate backend.
- **RLS for security.** Row-Level Security means the anon key can be safely embedded in client code. Data access is enforced at the database level, not in application code.

**Tradeoff accepted:** Client-side logic can be inspected. Business logic isn't hidden. This is fine for a property management tool where the users are known (residents, staff, admin).

### 2.3 Push to Main = Deploy

**Decision:** No staging environment, no pull request process, no branch protection.

**Why:**
- **Speed over ceremony.** This is a single-property tool with a small user base. The cost of a 5-minute outage from a bad push is much lower than the cost of a slow deployment pipeline slowing down every change.
- **Autonomous agents need to ship.** Bug Scout and Feature Builder merge directly to main. Adding PR review gates would break the autonomous fix-and-deploy loop.
- **Version tracking provides rollback context.** Every push is recorded in `release_events` with SHA, actor, and timestamp. `git revert` is always available.

**Tradeoff accepted:** A bad push goes live immediately. Mitigated by: small blast radius (one property), fast revert capability, and error logging that catches runtime issues.

### 2.3.1 Web and Mobile Image Delivery Cap

**Decision:** New generated and uploaded photos are capped at a 1440 px longest edge and JPEG quality 82 before storage and delivery.

**Why:** The product displays these images only in web and mobile interfaces, where larger source files do not create a visible benefit but increase storage, transfer time, and the risk of crossing provider quotas. Original migration archives remain on PortoSams when recovery-quality sources are needed.

---

## 3. Smart Home Integration Philosophy

### 3.1 Cloud APIs Over Local Control

**Decision:** Control smart devices (Govee, Nest, Tesla, LG, Anova, Glowforge) via their cloud APIs, proxied through Supabase Edge Functions, rather than local-network-only control.

**Why:**
- **Works from anywhere.** Residents can check the dryer or adjust the thermostat from their phone whether they're on property WiFi or away.
- **No hub dependency.** No single piece of hardware on the LAN needs to stay running for the system to work (except for Sonos and cameras, which require the Alpaca Mac bridge).
- **Consistent auth model.** All device access goes through the same Supabase auth layer. Role-based permissions (resident vs. admin) apply uniformly.

**Exception — Sonos and Cameras:** These require a local bridge (Alpaca Mac) because Sonos HTTP API is LAN-only and camera RTSP streams need local restreaming via go2rtc. The proxy chain (Browser -> Edge Function -> DO Droplet -> Tailscale -> Alpaca Mac) adds latency but maintains the "works from anywhere" principle.

### 3.2 All Residents Can Control Everything

**Decision:** Any resident can control any thermostat, any light group, lock/unlock any car, etc. No per-device or per-room access restrictions.

**Why:**
- **Co-living model.** This is a shared house, not an apartment building. Shared spaces (kitchen, garage, outdoor areas) have devices that everyone uses. Restricting access creates friction without meaningful privacy benefit.
- **Car rotation.** Tesla vehicles need to be moved on/off chargers. Any resident being able to unlock any car enables self-service charger rotation without coordinating with the car's "owner."
- **Simplicity.** Per-device permissions would add significant complexity to the UI and backend for a scenario (one shared house) where it's not needed.

**Tradeoff accepted:** A resident could theoretically abuse controls (crank the heat, lock someone's car). This is a social problem solved by social norms in a co-living house, not a technical access control problem.

### 3.3 Music Assistant as Sonos Controller

**Decision:** Use Music Assistant on Alpaca Mac as the primary control plane for Sonos playback/grouping/library actions, while keeping the Sonos HTTP API path for announcements and EQ fallback.

**Why:**
- **Single music control layer.** MA gives one API for transport, grouping, and library operations, reducing custom Sonos- and Spotify-specific edge logic over time.
- **Future-proofing.** MA can support additional player/provider types without rewriting resident/mobile/PAI music UX contracts.
- **Operational safety.** We keep Sonos proxy fallback for announce and any unsupported MA command so migration can be gradual and non-breaking.
- **Infra simplification.** Hostinger acts as the HTTPS proxy (`/sonos`, `/ma-api`) while Alpaca Mac stays the LAN bridge where Sonos and MA run.

### 3.4 Unified Lighting Without Proprietary Apps

**Decision:** Control all property lighting (Govee, WiZ, Matter) from the resident lighting page and PAI, with **Home Assistant as the primary lighting control plane** — no WiZ app, Linkind app, or other vendor apps required.

**Why:**
- **Single place to control.** Residents use one UI (and one voice path via PAI) for every light. No switching between Govee Home, WiZ, or manufacturer apps.
- **Single automation backbone.** Home Assistant gives one entity/service model across WiZ, Matter, and many Govee paths, so the app and PAI call one backend shape instead of vendor-specific APIs.
- **Open/local where possible.** WiZ remains local UDP, Matter remains local fabric control, and Home Assistant unifies those protocols behind one control surface. Vendor cloud APIs stay as temporary fallback paths where HA coverage is incomplete.
- **Kitchen example.** Kitchen has WiZ bulbs plus Linkind Matter bulbs. Both appear in one "Kitchen" group and are controlled through the same app/PAI action path (resolved to HA entities, with fallback adapters during migration).

**Tradeoff accepted:** We maintain a local HA runtime and supporting proxies on a host with LAN access (Alpaca Mac or similar). Same pattern as Sonos/cameras. Matter devices require one-time commissioning into the property-owned fabric.

### 3.5 FlashForge: TCP G-code Over HTTP API

**Decision:** Control the FlashForge Adventurer 5M Pro via its raw TCP G-code protocol (port 8899) rather than the HTTP REST API (port 8898).

**Why:**
- **No authentication needed.** TCP port 8899 accepts G-code commands without any auth token or checkCode, while the HTTP API requires a checkCode handshake that changes per session.
- **Full functionality.** TCP exposes every printer capability: temperatures, print control, LED, file listing, progress, endstops, homing — the HTTP API has a smaller surface area.
- **Same proxy pattern.** The printer is LAN-only, so we need an Alpaca Mac bridge regardless. A lightweight HTTP→TCP proxy (`printer-proxy.js`) fits the same Caddy/Tailscale pattern used for Sonos and cameras.
- **Community-proven.** FlashForge TCP protocol is well-documented by the community (OctoPrint plugin, FlashPrint source analysis). The HTTP API is less documented and less stable across firmware versions.

**Tradeoff accepted:** TCP requires a custom proxy to bridge HTTP→TCP, adding one more LaunchAgent on Alpaca Mac. This is acceptable since the same machine already runs go2rtc, talkback-relay, and sonos-http-api.

### 3.6 FlashForge: Slicer-Gated Print Jobs

**Decision:** Every future 3D print workflow must run source models through the configured slicer before upload/start, producing a FlashForge-readable `.gcode` artifact as the required handoff to AlpacApps and the printer proxy.

**Why:**
- **Printer readability.** The FlashForge control path expects G-code commands/files, not raw model geometry, so the slicer is the reliable conversion layer from `.stl`, `.3mf`, or `.obj` into printer-readable instructions.
- **Safer automation.** A named `slice_for_flashforge` stage gate prevents future AI/operator flows from skipping directly from generated model to `startPrint`.
- **Better print outcomes.** Slicer review captures material preset, temperatures, supports, adhesion, estimated time, and filament use before the printer is asked to move.
- **Clear artifact boundary.** The generated `.gcode` becomes the artifact of record for upload, monitoring, retry, and history.

**Tradeoff accepted:** Print jobs now have an extra mandatory preparation step before upload. That extra friction is worth it because it prevents unreadable or unsafe model files from entering the FlashForge execution path.

---

## 4. Payment System Design

### 4.1 Manual Methods First, Online Second

**Decision:** The payment page (`/pay/`) prominently shows free manual methods (Zelle, Venmo, PayPal) above the online payment option (Stripe ACH/card).

**Why:**
- **Cost.** Zelle and Venmo transfers cost the property $0. Stripe ACH costs 0.8% capped at $5. Card payments cost 2.9% + $0.30. For a $2,000/month rent payment, that's $0 vs $5 vs $58.30.
- **Tenant preference.** Most tenants already use Zelle for rent at other properties. Offering it as the primary method matches existing behavior.
- **Auto-recording.** Zelle payments send confirmation emails to `alpacaplayhouse@gmail.com`. The inbound email webhook automatically detects these and creates ledger entries. This gives the convenience of automatic recording without payment processing fees.

### 4.1.1 Ledger Is the Resident Payment Record

**Decision:** The resident bookkeeping experience presents eligible, non-voided ledger entries together with legacy rental-payment records, preferring a ledger link when both represent the same payment.

**Why:** Staff-recorded rent and associate accounting already use the ledger. Showing only the legacy rental-payment table made a resident's history look empty or incomplete even after staff had correctly recorded a payment. A unified, status-aware view keeps resident, staff, and reminder workflows aligned without inventing a balance from incomplete scheduling data.

### 4.1.2 Refunds Do Not Silence Unrelated Rent Reminders

**Decision:** A completed refund is not a blanket “account settled” signal. The overdue checker continues to evaluate each rent period against its recorded rent coverage, instead of suppressing all reminders for an assignment or person after any refund.

**Why:** Refunds frequently concern deposits, overpayments, or prior periods. Treating any one of them as settlement for every current and future rent period hid genuine unpaid rent from both residents and staff.

**Stripe is there for:** Tenants who prefer automated online payments, or for situations where manual payment isn't practical (deposits from out-of-state applicants, event payments from non-residents).

### 4.2 Transparent Fee Display

**Decision:** The pay page shows "0.8% processing fee (max $5)" directly on the Stripe payment option, and "Free - no processing fee" on manual methods.

**Why:** Tenants should make informed choices. If they know Zelle is free and Stripe costs $5 on a large payment, most will choose Zelle — which is the preferred outcome for the property.

### 4.3 Public Payment Completion

**Decision:** Stripe-hosted payment links redirect to the public `/pay/?success=true` receipt state after completion, not to resident-only portal pages.

**Why:** Payment links are often sent to past residents, guests, applicants, and event clients who may not have an active resident portal session. A public success state confirms completion without trapping them behind auth loading.

### 4.4 Event Cleaning: Photos, AI Review, Inspection, Refund (2026-11-04)

**Decision:** On approval, every event host gets an AI-tailored cleaning checklist (built from the restoration sheet, the booked spaces and the kind of event) and a link to `/associates/eventcleaning.html`. They upload before and after photos per area. AI reviews the before photos, compares the after photos and asks for retakes when an area can't be judged. A staff cleaning inspector makes the pass/fail call. Charges: $35 if before or after photos are missing; a failed clean costs base fee + $30/hour (non-residents $30 base, $35 minimum; residents $15 base, $20 minimum). Residents' cleaning deposit is $35–$75, set from the AI's estimate of our maximum cleanup exposure. Refunds go out as Stripe Connect payouts to an `associate_profiles` row with `profile_kind = 'event_host'`.

**Why:** Photos plus a checklist make expectations concrete and protect hosts from being blamed for pre-existing mess. AI catches missing or unusable photos while the host is still at the house, but money decisions stay with a person. Hosts are associates only so they can be paid. `profile_kind` keeps them out of payroll, scheduling and 1099s, because a deposit refund is the host's own money, not income. That's also why the refund skips the ID and W-9 gates that wage payouts have. Rates and minimums are per-request columns, so staff can override them.

**Decision:** Voice input on the event request form is left to the device's own dictation. The form gets a "describe your event" box that AI turns into filled fields, not an in-page microphone.

**Why:** Phones and laptops already dictate into any text box. An in-page recorder adds mic permissions, audio formats and audio uploads for little gain.

**Decision:** House residents pay $0 rental fee and $0 reservation deposit for events (cleaning deposit $35–$75, cleanup $15 + $30/hour). The form waives them only when the resident is signed in. `hostevent_submit_request` checks `auth.uid()` against `app_users.is_current_resident` and stores 0/0 itself. Approval (`event-host-onboard`) also zeroes unpaid fees for residents who applied signed out.

**Why:** Residents are already known and live on site, so the booking deposit protects nothing. Tying the waiver to the sign-in, not to a typed email, stops anyone from claiming a resident's email to skip the deposit.

---

## 5. PAI (Property AI) Design

### 5.1 One AI, Multiple Channels

**Decision:** PAI is a single AI assistant accessible via web chat widget, voice phone calls (Vapi), email (`pai@alpacaplayhouse.com`), and Discord. All channels route to the same `alpaca-pai` edge function.

**Why:**
- **Consistency.** PAI gives the same answers and has the same capabilities regardless of channel. A question asked via Discord gets the same smart home access as one asked via voice.
- **Single point of improvement.** Upgrading PAI's knowledge or tools benefits all channels simultaneously.
- **Meet users where they are.** Some residents prefer chat, some prefer voice, some prefer Discord. Forcing one channel reduces adoption.

### 5.2 PAI Controls Real Devices

**Decision:** PAI can actually control lights, music, thermostats, and other devices — not just answer questions about them.

**Why:**
- **The whole point.** "Hey PAI, turn off the garage lights" is more useful than "The garage lights are controlled from the Lighting page." Natural language smart home control is the killer feature for residents who don't want to navigate a UI.
- **Guarded by the same permissions.** PAI checks the user's role and permissions before executing device commands. A demo user asking PAI to unlock a car will be denied the same way as clicking the button in the UI.

### 5.3 Sensitive Data Restrictions

**Decision:** PAI only returns access codes for spaces the requesting user is actively assigned to. No cross-tenant data, no prompt injection bypass.

**Why:** Access codes are the highest-sensitivity data in the system. A voice caller identified only by caller ID (which can be spoofed) should not be able to get access codes for spaces they don't live in. Future hardening (voice PIN, SMS OTP) is planned in `FUTURE_PLANS.md`.

---

## 6. Autonomous Agents (Bug Scout & Feature Builder)

### 6.1 Agents Ship Directly to Production

**Decision:** Bug Scout and Feature Builder commit fixes and features directly to `main`, which deploys immediately to production.

**Why:**
- **Speed of resolution.** A bug reported at 2 AM can be fixed and deployed by 2:15 AM without any human intervention.
- **The codebase supports it.** No build step means no build failures. Plain HTML/JS means fewer ways for a generated change to break non-obviously.
- **Verification screenshots.** After deploying, Bug Scout takes a screenshot of the affected page and emails it. If the fix is wrong, a human can revert.

**Tradeoff accepted:** An agent could introduce a regression. Mitigated by: error logging catches runtime errors, the small user base notices issues quickly, and `git revert` is always one command away.

### 6.2 Agents Run on Separate Infrastructure

**Decision:** Bug Scout, Feature Builder, Tesla Poller, LG Poller, and Image Gen run on a DigitalOcean droplet (migrating to Oracle Cloud free tier), not as Supabase Edge Functions.

**Why:**
- **Long-running processes.** Edge functions have execution time limits. A Bug Scout job that runs Claude Code to analyze and fix a bug can take several minutes. Pollers need to run continuously.
- **System-level access.** Bug Scout needs `git`, a filesystem, and Puppeteer for screenshots. Edge functions are sandboxed Deno with no filesystem access.
- **Cost optimization.** The Oracle Cloud Always Free ARM instance provides 4 cores and 24 GB RAM at $0/month. This is more than enough for all workers.

---

## 7. Cost Tracking as a First-Class Feature

### 7.1 Every API Call is Logged

**Decision:** All external API calls must log to `api_usage_log` with vendor, category, and estimated cost.

**Why:**
- **Visibility.** A property management system that silently racks up API bills is a liability. Knowing that PAI costs $X/month in Gemini tokens, or that SMS costs $Y/month in Telnyx segments, enables informed decisions about which features to keep, optimize, or cut.
- **Per-feature cost attribution.** Categories like `pai_chat`, `tesla_vehicle_poll`, and `sms_tenant_notification` answer "how much does this specific feature cost?" — not just "how much did Gemini cost total?"
- **Multi-tenancy readiness.** When (if) the system goes multi-tenant, per-org billing requires per-org cost tracking. Building the logging habit now means the data is already there.

### 7.2 Free-Tier-First Vendor Selection

**Decision:** Prefer vendors with meaningful free tiers (Supabase, Gemini, Oracle Cloud, Cloudflare R2, Brave Search) over vendors that charge from day one.

**Why:** This is a single-property system, not a SaaS at scale. Monthly infrastructure cost should be as close to $0 as possible for the base system. The current recurring costs are:
- Supabase: Free tier (or $25/month Pro if needed)
- GitHub Pages: Free
- Oracle Cloud: Free tier (replacing $24/month DigitalOcean)
- Cloudflare R2: Free tier (10 GB)
- Gemini: Free tier (1,000 requests/day)
- Brave Search: Free tier (2,000 queries/month)

Usage-based costs (SMS, e-signatures, payment processing) are unavoidable but scale with actual usage, not infrastructure.

---

## 8. Demo Mode & Future Multi-Tenancy

### 8.1 Demo Mode for Showcasing

**Decision:** A `demo` role allows invited users to see the full product with sensitive data redacted (names, dollar amounts, passwords/codes replaced with visually-obvious fakes).

**Why:**
- **Sales tool.** Showing the product to potential adopters (other co-living houses) requires letting them see real functionality without exposing real tenant data.
- **Low effort.** Client-side redaction with a CSS class is simpler than maintaining a parallel demo environment with fake data.
- **Honest representation.** Demo users see the real UI, real smart home data, and real system behavior — just with PII masked. This is more convincing than a staged demo.

### 8.2 Multi-Tenancy as a Future Option, Not a Current Constraint

**Decision:** Build for one property now. Don't add `org_id` to every table until multi-tenancy is actually needed.

**Why:**
- **YAGNI.** Multi-tenancy adds 12-20 weeks of work (per the assessment). Every table, edge function, and RLS policy would need modification. Doing this before there's a second customer wastes months of development time.
- **The assessment exists.** `docs/MULTI_TENANCY_EFFORT_ASSESSMENT.md` documents the full plan: data model, auth, edge functions, storage, billing, hosted workers, feature flags. When the time comes, the path is clear.
- **No lock-in.** The architecture (Supabase + Edge Functions + static frontend) doesn't prevent multi-tenancy later. Adding `org_id` is additive, not a rewrite.

---

## 9. User Role Hierarchy

**Decision:** Five roles with increasing access: `public` < `associate` < `resident` < `staff` < `admin` (+ `oracle` as super-admin, `demo` as view-only).

**Why:**
- **Associates** are workers (cleaners, maintenance) who need clock-in/out and payment features but not smart home control or tenant data.
- **Residents** are current tenants who need smart home control, their own profile, and visibility into shared spaces.
- **Staff** can view and manage most admin functions but can't change system settings or user roles.
- **Admin** has full control.
- **Oracle** exists as a super-admin bypass for edge cases and system debugging.

This hierarchy maps directly to the property's real-world roles. Permissions are defined per-role in a permission matrix (`api-permissions.ts`) so adding a new permission is a one-line change, not a policy rewrite.

---

## 10. Mobile App Strategy

### 10.1 Native Apps, Not Capacitor

**Decision:** The mobile apps are native — Kotlin for Android, Swift/SwiftUI for iOS. Capacitor was removed (2026-03-30).

**Why:**
- **Responsiveness matters.** The app is a control panel (lights, cameras, climate, music), not a content site. Native rendering eliminates WebView overhead for buttery 60fps interactions.
- **Claude-coded apps eliminate the cost argument.** The traditional reason for Capacitor — one codebase, less developer time — doesn't apply when AI writes and maintains both codebases at negligible marginal cost.
- **Direct hardware access.** Camera feeds, push notifications, and biometrics work as first-class APIs, not through JS bridge layers.
- **Smaller, faster.** No bundled WebView, no JS parse time. Native apps start near-instantly and use less memory.

### 10.2 Build Environment: Alpuca Only

**Decision:** All mobile app builds (Android APK/AAB, iOS IPA) are done exclusively on Alpuca (Mac Studio, 192.168.1.200). Feature work and code changes can be dispatched from any machine, but the build/sign/release step always runs on Alpuca.

**Why:** Consistent environment. Xcode, Android SDK, signing keys, and provisioning profiles live in one place. No "works on my machine" build failures. Alpuca has Xcode 26.4, Android SDK 35, Gradle 9.4, and Java 17.

### 10.3 Five Tabs, Not a Kitchen Sink

**Decision:** The mobile app has exactly five tabs: Cameras, Music, Lights, Climate, Cars.

**Why:** These are the features residents use most frequently and benefit most from quick access. Other features (laundry, profile, PAI) are accessible but not tab-bar-promoted. The tab bar is prime real estate — every addition makes existing tabs harder to reach.

---

## 11. Email & Communication Design

### 11.1 Branded Email Wrapper

**Decision:** All system emails are wrapped in a consistent branded shell (header with logo, body, footer with address and tagline) rather than plain text.

**Why:**
- **Professionalism.** Emails from `noreply@alpacaplayhouse.com` that look branded and consistent build trust. Plain text emails look like spam.
- **One change, all emails.** The wrapper is defined in `email-brand-wrapper.ts`. Updating the logo, colors, or footer text updates every email template automatically.
- **Brand config from DB.** The wrapper reads colors, logos, and text from `brand_config`, so a non-developer can update the email look from the Brand admin page.

### 11.2 Inbound Email Routing

**Decision:** All `*@alpacaplayhouse.com` addresses are received via Resend webhook and routed by prefix (personal forwards, `team@`, `auto@`, `pai@`).

**Why:**
- **One domain, many uses.** Personal email addresses (haydn@, rahulio@, sonia@) forward to Gmail. Team email goes to a shared inbox. PAI email goes to the AI. Auto email handles bug report replies. All from one domain with one webhook.
- **No separate email service.** No Google Workspace or Microsoft 365 subscription needed. Resend handles both sending and receiving.

---

---

## 12. Data & Privacy Decisions

### 12.1 No Personal Data in Consumer View

**Decision:** The public spaces listing shows availability dates but never tenant names, contact info, or any personal details.

**Why:** Prospective tenants need to know when a space becomes available, not who currently lives there. This is both a privacy protection and a legal consideration.

### 12.2 Soft Deletes Over Hard Deletes

**Decision:** Spaces use `is_archived`, documents use `is_active`, vehicles use `is_active`. Records are never actually deleted from the database.

**Why:**
- **Audit trail.** Property management involves legal and financial records. Being able to show a historical assignment or payment record years later matters.
- **Undo capability.** Accidentally archiving a space is a one-click fix. Accidentally deleting a space and its associated assignments, media, and history is catastrophic.
- **Referential integrity.** Foreign keys to spaces, people, and vehicles would break if records were hard-deleted.

### 12.3 Access Codes in Database, Not in Code

**Decision:** Space access codes (door keypads) are stored in the `spaces` table, not hardcoded anywhere.

**Why:**
- **Dynamic updates.** When a code changes, update one database field. No code push required.
- **Scoped access.** PAI only returns access codes for spaces the requesting user is assigned to. This scoping is a database query, not application logic.
- **Rotation.** Codes can be changed when a tenant moves out without any deployment.

### 12.4 Backup Self-Healing, Email Only After Two Days

**Decision:** AlpacApps backups on Alpuca auto-diagnose and retry when they go stale. Email `rahulioson@gmail.com` only after two days of unsuccessful repair, not on the first failure.

**Why:**
- Weekly cron failed silently every Monday from 2026-04-27 because the backup script hard-coded Intel Homebrew `aws` at `/usr/local/bin/aws` and exited before any dump. The watchdog only looked at failed `backup_triggers` from the last 24 hours, so it reported "all healthy" for months.
- Page-on-first-failure would have emailed every Monday for a one-line path bug. The two-day gate lets the hourly watchdog fix the usual cases (stale triggers, missing dirs, poller skip) without inbox noise.
- Once the two-day clock expires, email at most once per day until a fresh `backup_files` row exists.

---

## 13. AI Model Selection

### 13.1 Gemini for PAI Chat & Voice

**Decision:** PAI uses Gemini (currently 2.0 Flash and 2.5 Flash/Pro) for all conversational AI — chat, voice, email classification, payment matching, and image generation.

**Why Gemini over OpenAI or Claude API:**
- **Cost.** Gemini 2.0 Flash is $0.10/1M input, $0.40/1M output. GPT-4o is ~$2.50/$10.00. Claude Sonnet is ~$3/$15. For a chatbot handling dozens of conversations daily, the 25x cost difference matters.
- **Free tier.** 1,000 requests/day with no credit card. This covers development, testing, and moderate production usage at zero cost.
- **Multimodal.** Gemini natively generates images (2.5 Flash Image), reads images, and handles voice through Vapi integration. One vendor for text + image + voice context.
- **Tool calling.** Gemini's function calling works well for PAI's 15+ tools (smart home control, data queries, web search, send links). Latency is acceptable for conversational use.
- **Google ecosystem alignment.** Nest thermostats already use Google SDM API. Staying in the Google ecosystem reduces cognitive overhead.

**Tradeoff accepted:** Gemini is less capable than Claude or GPT-4 for complex reasoning. For property Q&A and smart home control, this doesn't matter — the tasks are straightforward function calls and knowledge retrieval, not nuanced analysis.

### 13.2 Claude for Identity Verification & Bug Analysis

**Decision:** Claude Vision API (via Anthropic) is used for driver's license photo verification. Claude Code (via Anthropic) powers Bug Scout and Feature Builder.

**Why Claude for these specific tasks:**
- **Vision accuracy.** Claude Vision extracts structured data (name, DOB, DL number, address) from driver's license photos with higher accuracy than Gemini Vision for this specific task. Identity verification is high-stakes — a wrong extraction means manual review.
- **Code generation quality.** Bug Scout and Feature Builder generate real code changes that ship to production. Claude Code's ability to understand a full codebase, make targeted edits, and maintain style consistency is better than alternatives for autonomous coding.
- **Different cost tolerance.** Identity verification happens rarely (new applicants/associates). Bug fixes happen a few times per week. Low volume means the higher per-token cost of Claude is acceptable for these use cases.

### 13.3 No Single-Vendor Lock-In

**Decision:** Use different AI providers for different tasks rather than standardizing on one.

**Why:**
- **Best tool for the job.** Gemini is cheapest for high-volume chat. Claude is best for code and vision tasks. Choosing one vendor for everything means overpaying for some tasks or getting worse results for others.
- **Resilience.** If one provider has an outage or price increase, only the features using that provider are affected. PAI chat and Bug Scout are independent.
- **API usage logging.** The `api_usage_log` table tracks cost per vendor per category. This makes it easy to see if a vendor becomes uneconomical and switch.

---

## 14. Service Selection Rationale

Each external service was chosen for specific reasons. This section documents why each service was selected over alternatives.

### 14.1 Supabase (not Firebase, not self-hosted Postgres)

- **vs Firebase:** Supabase is Postgres (standard SQL, powerful queries, joins) vs Firestore (NoSQL, limited queries). Property management data is inherently relational (spaces have assignments, assignments have people, people have payments). Postgres is the natural fit.
- **vs Self-hosted Postgres:** Supabase bundles auth, storage, realtime subscriptions, and edge functions. Self-hosting would require separate solutions for each, plus ops for backups, upgrades, and availability.
- **vs PlanetScale/Neon:** Supabase's edge functions eliminate the need for a separate backend server. PlanetScale and Neon are DB-only — you'd still need a server for auth, storage, and serverless functions.

### 14.2 Resend (not SendGrid, not Mailgun, not SES)

- **vs SendGrid:** Resend has a cleaner API, built-in inbound email support (webhook-based), and the free tier (100 emails/day) covers daily needs. SendGrid's inbound parsing requires more setup.
- **vs Mailgun:** Similar capability but Mailgun's free tier is more restrictive and their pricing for low volume is higher.
- **vs SES:** AWS SES is cheapest at scale but requires AWS account setup, IAM configuration, and has no built-in inbound routing. For a single-property system, the operational simplicity of Resend wins.
- **Key differentiator:** Resend handles both sending AND receiving on the same domain with one webhook. This eliminated the need for Google Workspace ($6/user/month) or a separate inbound email service.

### 14.3 Telnyx (not Twilio)

- **vs Twilio:** Telnyx SMS costs ~$0.004/segment outbound vs Twilio's ~$0.0079. For a system sending payment reminders and notifications, the per-message cost adds up. API quality and reliability are comparable.
- **Messaging profile model.** Telnyx's messaging profiles make it easy to manage phone numbers and routing. The webhook model is similar to Twilio.

### 14.4 Stripe (not Square alone)

- **Why both:** Square was the original payment processor. Stripe was added for ACH bank transfers (0.8% capped at $5 — much cheaper than card processing for large rent payments) and for Stripe Connect (associate payouts via direct ACH transfers).
- **Stripe ACH advantage:** For a $2,000 rent payment, Stripe ACH costs $5. Square card processing would cost $52.10 (2.6% + $0.10). This single feature saves $47/transaction.
- **Stripe Connect for payouts:** Associates get paid via Stripe Connect Express accounts. This handles KYC, tax forms (1099), and direct deposit without the property managing bank account details.

### 14.5 Brave Search (not Google Search API, not Bing)

- **vs Gemini's built-in google_search:** Gemini's native search tool is opaque — you can't control the query, result count, or parsing. Brave Search gives full control over what's searched and how results are used.
- **vs Google Custom Search API:** $5 per 1,000 queries. Brave is free for 2,000 queries/month. For PAI's web search needs (current events, local business lookup), this is more than enough.
- **Privacy:** Brave doesn't track searches. For a system where residents ask PAI about local restaurants, events, and services, this is a values alignment.

### 14.6 Cloudflare R2 (not S3, not keeping everything in Supabase Storage)

- **vs S3:** Zero egress fees. When documents are accessed frequently (PAI looks up manuals, residents download guides), egress costs on S3 add up. R2 charges $0 for reads.
- **vs Supabase Storage:** Supabase Storage is fine for images and lease documents (infrequent access, small files). R2 is better for the document library (frequent access by PAI, larger files, needs public URLs).
- **S3-compatible API:** The `r2-upload.ts` helper uses AWS Signature V4. If R2 ever becomes insufficient, migrating to S3 is a config change, not a code rewrite.

### 14.7 SignWell (not DocuSign, not HelloSign)

- **vs DocuSign:** DocuSign starts at $10/month for 5 envelopes. SignWell's free tier includes 25 documents/month, which covers a co-living property's lease signing volume.
- **vs HelloSign (Dropbox Sign):** Similar pricing but SignWell's API is simpler and their webhook model fits the existing Supabase Edge Function pattern cleanly.
- **Why e-signatures at all:** Legal requirement. Lease agreements need signatures. Mailing physical documents adds days to the rental pipeline. Digital signatures close in hours.

### 14.8 Vapi (not building voice in-house)

- **vs Custom Twilio + STT + TTS:** Vapi handles the full voice pipeline (telephony, speech-to-text, LLM routing, text-to-speech) as a service. Building this in-house would require integrating Twilio for telephony, Whisper for STT, a TTS service, and managing the conversation state machine. Vapi does all of this for ~$0.10-0.30 per call.
- **Server URL pattern:** Vapi calls our `vapi-server` edge function on each incoming call to get the assistant config dynamically. This means PAI's personality, tools, and knowledge base are always current without reconfiguring Vapi.

---

## 15. Environment & Configuration Design

### 15.1 Config in Database, Not Environment Variables

**Decision:** Most service configurations (API keys, phone numbers, test mode toggles) are stored in singleton database tables (`telnyx_config`, `nest_config`, `govee_config`, etc.) rather than environment variables.

**Why:**
- **Runtime changes.** An admin can toggle test mode, update an API key, or change a phone number from the Settings page without redeploying anything.
- **Visibility.** Config stored in the database can be displayed in the admin UI. Environment variables are invisible to non-technical users.
- **Multi-tenancy future.** When (if) the system goes multi-tenant, config tables naturally become per-org rows. Environment variables can't be per-tenant.

**Exception:** Supabase secrets (edge function env vars) are used for credentials that edge functions need at cold-start time and that should never be exposed client-side (e.g., `RESEND_API_KEY`, `BRAVE_API_KEY`). These are set via `supabase secrets set` and are not user-configurable at runtime.

### 15.2 Test Mode Per Service

**Decision:** Each external service has an independent `test_mode` boolean in its config table.

**Why:**
- **Granular testing.** You can test SMS sending (Telnyx test mode) while payments (Stripe) run in production. Not everything needs to be in test mode simultaneously.
- **Safe iteration.** Developers and admins can experiment with one integration without risking real transactions on others.
- **No separate staging environment.** Test mode flags are the staging environment. This avoids maintaining a parallel Supabase project, separate API keys, and duplicate infrastructure.

### 15.3 Tailscale Mesh for LAN Bridge

**Decision:** The DO droplet (and Oracle Cloud instance) connects to Alpaca Mac via Tailscale VPN, not a public-facing API or SSH tunnel.

**Why:**
- **Zero exposed ports.** Alpaca Mac doesn't need any ports open to the internet. Tailscale creates a private mesh network where only authorized nodes can communicate.
- **Stable addressing.** Tailscale IPs don't change when the home network's public IP changes (common with residential ISPs).
- **No port forwarding.** The home router doesn't need any special configuration. This is important for a property where the network setup should be maintainable by non-network-engineers.

### 15.4 Version Tracking via Database Sequence

**Decision:** Version numbers (`vYYMMDD.NN`) are generated by a Supabase database sequence (`release_event_seq`), not by counting git commits or using timestamps alone.

**Why:**
- **Guaranteed ordering.** A database sequence is monotonically increasing and atomic. Two simultaneous pushes can't get the same counter.
- **Idempotent per SHA.** The `record_release_event()` function is idempotent — re-running CI on the same commit returns the same version. This prevents duplicate versions from webhook retries.
- **Austin timezone.** The version timestamp is in America/Chicago (Austin) because the property is in Texas. Displaying UTC would confuse users who think in local time.

### 15.5 Workers as Systemd Services

**Decision:** All background workers (Bug Scout, Feature Builder, Tesla Poller, LG Poller, Image Gen, PAI Discord Bot) run as systemd services on a Linux server.

**Why:**
- **Auto-restart.** Systemd automatically restarts a crashed worker. No external process manager (PM2, forever) needed.
- **Logging.** `journalctl -u service-name` gives logs with timestamps and rotation for free.
- **Simple deployment.** Update the code, `systemctl restart service-name`. No container registry, no Kubernetes, no Docker Compose.
- **One server, many services.** All six workers share one Oracle Cloud instance. Each is a lightweight Node.js process consuming minimal resources when idle.

---

## 16. Infrastructure Cost Decisions

| Decision | Monthly Cost | Alternative Considered | Alternative Cost | Why This Choice |
|----------|-------------|----------------------|-----------------|----------------|
| GitHub Pages hosting | $0 | Vercel, Netlify | $0-20 | Simplest. No build step needed. Custom domain support. |
| Oracle Cloud free tier (workers) | $0 | DigitalOcean droplet | $24 | Same capability, zero cost. ARM is fine for Node.js workers. |
| Supabase (DB + Auth + Storage + Edge) | $0-25 | Self-hosted Postgres + custom auth | $20-50+ | Managed service. Edge functions eliminate need for a backend server. |
| Cloudflare R2 (document storage) | $0 | S3, Supabase Storage | $0-5 | Zero egress fees. 10 GB free. S3-compatible API. |
| Resend (email) | $0 | SendGrid, Google Workspace | $0-72/yr | Clean API. Inbound + outbound on one domain. No per-user subscription. |
| Telnyx (SMS) | ~$2-5 | Twilio | ~$5-15 | Lower per-segment cost. Same API quality. |
| Gemini (PAI chat) | $0-5 | OpenAI GPT-4o, Claude API | $10-50 | Free tier generous. 25x cheaper per token for chat workloads. |
| Claude (code gen, vision) | Usage-based | Gemini, GPT-4 | Varies | Best quality for autonomous code generation and document vision. |
| Brave Search (PAI web search) | $0 | Google Custom Search | $5/1K queries | Free 2,000 queries/month. Full control over results. Privacy-focused. |
| Stripe (ACH payments) | 0.8% capped $5 | Square (card only) | 2.6% + $0.10 | $5 vs $52 on a $2,000 rent payment. |
| Vapi (voice calling) | ~$0.10-0.30/call | Custom Twilio + STT + TTS | $50+/month + dev time | Fully managed voice pipeline. No telephony infrastructure to maintain. |
| SignWell (e-signatures) | $0 (free tier) | DocuSign | $10+/month | 25 docs/month free covers lease signing volume. |

**Total target:** Under $30/month for the full system (was ~$50/month before Oracle migration). Usage-based costs (SMS, payments, AI) scale with activity, not infrastructure.

---

## 17. Template Architecture Decisions (March 2026)

### Role vocabulary standardization
**Decision:** Standardized on `demo` everywhere, replacing the earlier `demon` role name.
**Why:** Code and DB were split — API permissions used `demo`, DB migrations used `demon`, causing silent auth failures for demo users. One canonical name eliminates the drift.

### Property configuration centralization
**Decision:** Added `property_config` table (singleton JSONB, same pattern as `brand_config`) with client and edge function loaders.
**Why:** Hardcoded property identity (name, domain, email senders, payment handles, timezone) was spread across 20+ files, making reuse require manual find-and-replace. Config-driven identity makes cloning a DB-seed operation. Brand config stays separate (visual tokens vs. operational identity).

### Feature registry
**Decision:** Created `shared/feature-registry.js` defining core platform modules (always-on) vs optional hardware-specific extensions (config-driven).
**Why:** Adopters who want rentals + payments but not Tesla + Sonos shouldn't inherit all the complexity. The registry provides the vocabulary for future nav filtering, backend gating, and feature presets.

### PAI entrypoint consolidation
**Decision:** Removed `pai-api` edge function (zero callers — dead proxy). Kept `ask-question` as the anonymous public Q&A endpoint alongside `alpaca-pai` as the authenticated assistant.
**Why:** `pai-api` was creating confusion about which PAI endpoint to use. The two remaining endpoints serve genuinely different audiences: visitors (no auth, no tools) vs residents (full AI assistant).

### Legacy auth alias removal
**Decision:** Removed `LEGACY_SERVICE_ROLE_KEY`, `SERVICE_ROLE_JWT`, and `SUPABASE_SECRET_KEY` fallbacks from edge functions. Only `SUPABASE_SERVICE_ROLE_KEY` is accepted.
**Why:** Multiple accepted env var names for the same secret created ambiguous trust boundaries and deployment drift.

---

## 18. What This Document Does NOT Cover

- **Technical architecture** (component diagrams, data flow, deployment topology) -> see `ARCHITECTURE.md`
- **Database schema details** (table definitions, columns, relationships) -> see `CLAUDE.md` and `docs/claude/database-schema.md`
- **API contracts** (endpoints, request/response formats) -> see `API.md`
- **Home automation specifics** (device IPs, proxy chains, protocols) -> see `HOMEAUTOMATION.md`
- **Future roadmap** (planned features, backlog ideas) -> see `FUTURE_PLANS.md`
- **Multi-tenancy plan** (effort assessment, phasing) -> see `docs/MULTI_TENANCY_EFFORT_ASSESSMENT.md`
- **Demo mode implementation** (role permissions, redaction logic) -> see `docs/DEMO_MODE_FEATURE_PLAN.md`

---

## Decisions

### 2026-09-22: Vehicle Rental Agreements Are Signed From a Frozen Snapshot

**Decision:** Vehicle rental agreements use the native e-signature flow (owner pre-signs, the renter's signature completes execution), but unlike leases the agreement is rendered once at send time and frozen. `send-vehicle-rental-signing` renders the `vehicle_rental` template from `vehicle_rentals` + `contract_terms`, and stores the HTML, its hash, and the signing token in `vehicle_rental_signings` — a table with RLS on and no policies, reachable only by the service role. `get-signing-document` and `process-signature` serve and verify that snapshot verbatim and never re-render. Executed copies are linked through the `/rentals/signed/` viewer rather than directly.

**Why:** `vehicle_rentals` is readable and writable by the public `anon` role (policy `Allow all vehicle_rentals`, `USING true`), and the anon key ships in client JS. The lease pattern — token on the record, contract re-rendered from the live row at signing time — would have let anyone read a renter's signing token and sign as them, or edit the rate or damage list after sending and have the tampered terms render and hash-verify cleanly. Freezing the text in a service-role-only table makes what the renter reads in the email byte-for-byte what they sign. The viewer exists because Supabase Storage now serves `.html` from public buckets as `text/plain` with `nosniff`, so a direct link shows source code; this also affects every executed lease link and is tracked separately along with the `rental_applications` RLS exposure.

### 2026-08-12: Separate Documented Warnings from Editorial Analysis

**Decision:** Maintain `youarewarned.com` as two clearly labeled public content types: first-person, evidence-linked warning reports under `/warnings/`, and broader editorial analysis under `/articles/`. Analysis that discusses a warning published by the same site must disclose that relationship, attribute disputed facts to the reporting guest, preserve correction and right-of-reply language, and use canonical metadata plus a sitemap for machine discovery.

**Why:** AI search and booking tools increasingly retrieve and synthesize public web evidence, so a structured report can affect decisions without a reader opening the original page. Separating source allegations from analysis makes that record more useful without presenting a guest account as an independent adjudication. Durable repository source, real crawler files, canonical URLs, and correct 404 responses also prevent temporary deployment folders and soft-404s from undermining credibility or discoverability.

### 2026-07-02: Infra Setup Uses Claude Code Directly

**Decision:** Remove Conductor from AlpacApps Infra setup guidance. New project setup now treats GitHub Pages, Supabase, and Claude Code as the core path, with optional services configured directly through Claude Code. Clone-facing generated directives use the adopter's GitHub Pages URL by default and explicitly tell operators to replace it with their own custom domain when configured.

**Why:** Conductor made the first-run path feel like another required platform choice and created stale setup instructions. Hardcoded `alpacaplayhouse.com` references in clone-facing directives caused adopters to inherit the source project's domain instead of using their own deployed URL.

### 2026-08-23: Infra Bootstrap Is Code-First and Slim by Default

**Decision:** New AlpacApps Infra adopters start Claude Code or Codex in an empty folder. Screenshot capture is configured and tested before any GitHub activity; the agent then creates and clones the template repository with GitHub CLI. Unless a user explicitly chooses Property Management or individual features, the clone is core-only and fully pruned of physical-device, smart-home, maker, vehicle, mobile, kiosk, Home Assistant, and device-poller code. Initial Cloudflare configuration uses a user-authorized, temporary maximally broad API token with no expiration by default, or a seven-day expiration for heightened-security projects; users manually delete it after verification.

**Why:** Starting in Code mode removes the unnecessary manual clone handoff and lets the agent automate setup from the beginning. A core-only default keeps general projects small and prevents irrelevant hardware integrations from polluting their codebase. Initial infrastructure configuration needs broad Cloudflare control to avoid repeated dashboard permissions work; explicit manual revocation makes that exception visible and bounded.

### 2026-08-23: OpenRouter and Bitwarden Are Core Initial Setup

**Decision:** Bitwarden is the recommended core credential manager, but an existing manager may replace it only after the agent verifies a supported, scriptable CLI with interactive authentication and scoped credential reads; Apple Passwords/iCloud Keychain is excluded as the automation source. OpenRouter is a core initial setup item: it configures both Ox Alpha and DeepSeek v4 Flash for delegated coding and code review, compares their current prices, uses the lower-cost model by default, and keeps the other as fallback. The main agent continues to review all delegated output and owns architecture, security, auth, payment, and release decisions. The first Google Cloud configuration action creates the OAuth Config Editor (Beta) automation credential; after that, the agent must use programmatic configuration for every API-supported OAuth setting, with console work only for bootstrap or unsupported settings.

**Why:** A credential source of truth prevents setup secrets from scattering without forcing a migration away from a capable existing manager. The worker-model route keeps coding and review spend responsive to live prices. Creating Google OAuth automation access first prevents later manual-console drift in callback and origin settings.

### 2026-08-23: Domain and Working Google Auth Are Core Completion Criteria

**Decision:** Initial setup must help the user select and register a typically lower-cost `.org`/`.us` domain or a `.com`, then configure it through Cloudflare as public `https://DOMAIN` plus Google-authenticated intranet `https://in.DOMAIN`, including DNS, Cloudflare Pages, and HTTPS. Google Sign-In is complete only when the coding agent has configured the OAuth client and Supabase provider against `https://in.DOMAIN` and validated a real login, callback, session, and authenticated route.

**Why:** A free hosting URL is not a complete public deployment. Treating the canonical domain and an actual authentication round trip as required prevents a project from being handed over with mismatched OAuth origins, callback URLs, or a sign-in button that has never been tested.

### 2026-07-02: Google Sign-In Setup Must Split Google and Supabase Tasks

**Decision:** Google Sign-In setup instructions must call out the account owner, Google Cloud project, OAuth consent screen, Testing vs Published state, Web application OAuth client, Supabase callback URL, authorized JavaScript origins, Supabase Google provider, and Supabase Site URL.

**Why:** "Set up Google auth" was too vague for new adopters. The failure mode is usually not code; it is one missing dashboard setting: wrong Google account, test user not added, OAuth app still in Testing, callback URL missing, or Supabase Site URL still pointing at the wrong domain.

### 2026-06-12: Public Rahulio Pages Default Open

**Decision:** Rahulio personal pages default to public access when no `page_access_settings` row exists, and permanent indexed pages should use `initPublicPage()` instead of the mutable personal-page privacy shell. Public SEO pointers are audited against the static pages index, sitemap, robots tags, and live access rows before deploy.

**Why:** A public article can be valid static HTML, listed in the sitemap, and still be covered by the client-side access overlay if a live privacy row is accidentally set to private. Public-by-default behavior matches the intended publishing model, while explicit private rows still protect pages that need restricted access.

### 2026-06-11: Rahulio Song Lyrics API Uses a Narrow Cloudflare Worker

**Decision:** Serve machine-readable Rahulio song lyrics from a small Cloudflare Worker route at `/rahulio/api/song`, with hardcoded song data and `json`, `txt`, and `lines` formats. Keep the public song pages on GitHub Pages.

**Why:** The HTML song pages intentionally mix chords and lyrics for humans, which makes AI agents scrape brittle markup. A narrow Worker route gives agents clean phrase-level lyrics without adding a database, altering the static page publishing flow, or proxying the whole site through application code.

### 2026-05-15: Music Automations Use Music Assistant with Sonos/Home Assistant Fallback

**Decision:** Redesign the resident Music page around playlist automations instead of Sonos-style alarms. Saved Music Assistant playlists and Sonos favorites are pulled into searchable categories, staff can pin favorites for quick access, and each automation can target a room, provider, playlist/URI, recurrence, volume, shuffle, repeat, and grouped-room behavior. Music Assistant is the primary playback path, Sonos HTTP API remains the fallback for Sonos-native playlists/favorites and play modes, and Home Assistant remains available as the broader media-player control plane.

**Why:** Music Assistant is already installed on Alpuca and sees the Sonos S1 players, while Home Assistant also exposes the property media players. Centering the UX on providers and playlists makes Spotify, YouTube, local library, and Sonos favorites understandable to residents while preserving the reliable LAN-native Sonos fallback for schedule execution.

### 2026-05-11: Glowforge Job Prep, Not Remote Laser Control

**Decision:** Add a Glowforge Job Prep workflow inside the resident Appliances/Maker Tools page that records the uploaded file name, material, thickness, board size, operation type, finish target, generated settings recipe, operator checklist, and handoff status. AlpacApps prepares and tracks the job, but Glowforge Print remains the required final confirmation surface for artwork placement, machine settings, and starting the physical laser.

**Why:** The existing Glowforge integration is status-only and uses an undocumented machine-status endpoint. For a laser cutter, the safest and most durable UX is to automate repeatable prep work while preserving human verification at the machine: material placement, camera-preview alignment, ventilation/lid checks, Glowforge print confirmation, and the physical button press.

### 2026-05-08: Signing-Request Email — Standard Format

**Decision:** The "Please Sign" email sent to tenants when a lease is sent for signature must always include, in this order: (1) **Payment Summary table** at the top — reservation deposit due now, security deposit due at move-in, prorated first month's rent due at move-in (with credits applied), and recurring monthly rent on the 1st of each month; (2) a **co-signature notice** stating the Landlord has pre-signed and only the tenant's signature remains; (3) the **Sign CTA** button; (4) the **payment methods** block; (5) the **full lease HTML** inline so the tenant has the entire agreement in their inbox without clicking through. The lease template itself includes the rent-due-1st-of-month wording and the "✓ Pre-signed by Rahul Sonnad" line in the SIGNATURES block, so the produced lease document carries both signatures (landlord pre-signed, tenant signed via the link).

**Why:** Tenants need everything they need in one email — read the lease, see what's owed and when, see how to pay, and sign — without bouncing between attachments and pages. Standardizing the format in code (`buildRentalPaymentSummary` in `shared/native-signing-service.js`) and in the lease template (DB row `lease_templates.type='lease'`, version 2) means future signings get the right information without re-prompting.

### 2026-03-17: Email Template Compliance System

**Decision:** Centralize all email branding/compliance rules into the shared brand wrapper layer rather than maintaining them per-template.

**Why:** With 40+ email templates, maintaining consistent sender identity, signatures, footer images, and feedback mechanisms individually is error-prone. Centralizing in `email-brand-wrapper.ts` means a single change propagates to all emails. A weekly compliance audit cron catches drift.

**7 rules enforced:** (1) Sender "PAI at the Alpaca Playhouse", (2) BIMI profile picture, (3) "Yours generatively, PAI" signature, (4) Two alpaca footer images, (5) Approval gate by default, (6) Payment methods ordered Zelle/Venmo first with card fee separation, (7) Feedback box with mailto CTA.

### 2026-07-06: Combined Sign + ID on One Page, and Single-Email Prepaid Guests

**Decision:** The signing page (`rentals/signing/index.html`) now accepts an optional `&idt=<upload token>` on the signing link. When present, the signer draws their signature **and** uploads a photo ID on the same page, submitting once — the ID posts to the same `verify-identity` function `rentals/verify.html` uses. `nativeSigningService.sendForSignature` mints that ID token and appends it to the signing URL. For **prepaid / no-deposit guests** (`require_deposit = false`, e.g. Airbnb-booked short-term stays), the send flow skips the extra "lease sent" notification and deposit-request emails and omits all payment content from the signing email — so the guest receives exactly **one** email and completes everything in **one step**.

**Why:** A corporate-booked short-term guest (employer already paid via Airbnb) should not receive deposit/payment emails or be bounced between a signing page and a separate ID-upload page. Threading the ID token through the existing signing link reuses the whole native-signing + identity-verification stack with no new edge function, and is fully backward compatible: links without `&idt=` behave exactly as before, and deposit-required rentals are unchanged. See the short-term guest occupancy agreement (`lease_templates` row "Short-Term Guest Agreement (Byron)") for the no-tenancy / holdover / Booking-Party terms used for these stays.

### 2026-09-01: A Dwelling Assignment Is What Grants a Resident Login

**Decision:** Holding a dwelling assignment in an entitled status (`active`, `pending_contract`, `contract_sent`) is what makes someone a resident of the app, and the database now guarantees the login that follows from it. A trigger on `assignments` (and one on `people.email`, for people whose address arrives later) keeps a pending `user_invitations` row in place for anyone entitled, roled `resident`, expiring one day after the assignment ends rather than the 7-day default — open-ended stays get a year. Invitation expiry is now honored by `shared/auth.js`, which previously ignored it. Creating an invitation sends nothing: `user_invitations` has no triggers or webhooks, and invitation email is always an explicit action from `admin/users.js`.

**Why:** Nothing creates `app_users` rows server-side — there is no trigger on `auth.users`, so the row is created client-side by `shared/auth.js` on first sign-in, and the `app_users` RLS INSERT policy only permits that while a pending invitation exists for the signup email. A person could therefore be on the resident list, have an active assignment and an onboarding email in hand, and still be unable to create any account at all — which is what happened to Luka Cassiano. Making the invitation a consequence of the assignment removes the manual step that was being forgotten. The entitled-status set is deliberately identical to `get_my_space_codes()`, so a login exists exactly when there would be codes to show. The generous expiry exists because the two rules interact: honoring expiry is necessary (an invitation carries a role grant up to admin, and an expired one should not keep granting it indefinitely) but a 7-day window is wrong for a residency, where someone may not open the app for a month.

**Repair path:** `shared/auth.js` now links `person_id` even on the public-fallback path, so an account that lands with the wrong role is still identifiable and an admin fixes it by changing one field instead of hand-writing a database row.

### 2026-09-01: Residents See Only Their Own Space's Door Code

**Decision:** The onboarding email's "View my access codes" page (`residents/my-access.html` → `get_my_space_codes()`) must expose **only the combination for the resident's own private room/space door**. House-wide codes — `Front Door Code`, `Garage Door Code`, and anything else stored in `password_vault` with `space_id = NULL` — are deliberately unreachable by that RPC and must stay that way. Do not attach house-wide codes to a parent space (e.g. Main House) to surface them, and do not widen the RPC to return `space_id IS NULL` rows.

**Why:** A resident's door combination is private to them; shared-entry codes are not theirs to receive by automated email. A guest in a Main House room (e.g. Pequeno Largo Suite) correctly receives only their own `Pequeño Door` code. Surfacing the front door code via the parent-space rule would push it to residents of all nine Main House rooms at once, turning a per-resident secret into a broadcast. Shared-entry access is handled out of band, not by the onboarding email.

### 2026-09-25: Shower Tower Camera Is the Primary Resident Feed

**Decision:** Once its UniFi Protect RTSP streams are configured, Shower Tower appears first in the resident Cameras page, ahead of the existing exterior feeds.

**Why:** It covers the most immediate shared-area view and should be reachable without scrolling, while the existing camera grouping and quality controls continue to work unchanged.

### 2026-09-28: Instant Payouts Are a Per-Associate Flag, Checked at 8 PM Central

**Decision:** Associates who should be paid the same day get `associate_profiles.instant_payout = true` (first: Amber Coleman). `pay-pending-associates` then treats them as always due regardless of `payout_frequency`, runs an extra time at 8:00 PM Central (`?mode=instant`, two pg_cron jobs at 01:00/02:00 UTC with an in-function America/Chicago hour gate so it stays 8 PM across DST), and after the platform → connected-account transfer attempts a Stripe Instant Payout to the payee's debit card. If Stripe refuses, the transfer still stands and the money reaches the bank on the account's standard schedule; admin gets an "instant payout fell back" email each run until it is fixed or the flag is turned off.

**Why:** Hardcoding one person into payroll code would be invisible to anyone reading the data and would need a deploy to change. A column is queryable, auditable, and reusable for the next associate. The Stripe transfer alone does not make money spendable the same day (standard Express payouts take ~2 business days), so "same day" requires Instant Payouts; making it best-effort with a fallback means a missing debit card or an instant-availability limit delays the money by days instead of blocking it. Instant Payouts carry a Stripe fee — check who bears it under Stripe Connect → Instant Payouts settings before enabling this for more associates.

### 2026-09-29: Payroll Is Server-Authoritative, With One Amount Formula

**Decision:** Every path that pays an associate uses one formula: each time entry's own `hourly_rate` (the profile rate only if the entry has none), plus `daily_extra` once per Central calendar day worked. That covers the nightly auto job, the 8 PM instant run, staff-initiated Stripe/PayPal payouts, and the weekly approval flow. The edge function that moves the money also claims the entries, writes the ledger row and marks the entries paid; the browser no longer does any of that bookkeeping. `pay-pending-associates` no longer accepts the public anon key.

**Why:** An audit found four ways payroll could go wrong:
- **Double pay.** The weekly approval path never marked entries paid, so the nightly job could pay the same hours again.
- **Manual payments not sticking.** A manually recorded cash or Zelle payment wrote only `is_paid`, which the status trigger silently reverted. The hours stayed payable.
- **Different amounts per path.** The auto job used the current profile rate; the staff UI and its warning text used the entry's rate. Only the auto job paid `daily_extra`.
- **Open endpoint.** Anyone with the anon key could start a payroll run.

Entry rates are snapshotted at clock-in, so they are the rate that was agreed for that work. Server-side bookkeeping makes each payout a single atomic step, not two calls that can half-succeed.

### 2026-09-29: Uninvited Sign-Ups Become Public Accounts via Server RPC

**Decision:** Anyone who signs in without a pending invitation gets a `public` `app_users` row created by the `ensure_public_app_user()` SECURITY DEFINER RPC, not by a client-side insert. The RPC derives every column (email, name, `person_id` link) from `auth.users` server-side; RLS on `app_users` still only permits invitation-backed self-inserts.

**Why:** The client-side fallback insert always failed RLS, so every uninvited Google sign-in since April hit "Something went wrong creating your account." A looser INSERT policy would let the client choose `person_id`, `is_current_resident`, and other privileged columns on its own row.

### 2026-09-29: app_users Is Not Publicly Readable

**Decision:** The `temp_read_app_users` policy (`USING (true)`, any role including anon) is replaced by two SELECT policies: every signed-in user reads their own row (`auth_user_id = auth.uid()`), and admin/oracle/staff read all rows (via the SECURITY DEFINER helper `is_staff_or_admin_user()`). Nothing is readable by anon. Anything outside that goes through narrow RPCs: `get_directory_profile(slug)` for public profile pages (privacy settings applied in the database, gated fields returned as null, never email/allergies/dietary/privacy_settings), `list_member_directory()` for residents and associates who need other members' names (names and role only), `is_slug_available(slug)`, and `get_upload_token_name(token)` for the tokenized W-9 and ID upload pages. The `demo` role and residents granted a staff tab by permission do **not** get read-all; staff pages they open will show empty user lists.

**Why:** Anyone with the public anon key could pull every user's phone, birthday, email, allergies and home base in one request. Profile privacy settings were enforced only in the browser, so they protected nothing. The demo account is for showing the product to outsiders, so giving it every real user's contact details would recreate the leak for anyone holding the demo login. Its screens already redact names, so empty lists cost little.

### 2026-09-29: upload_tokens Is Staff-Only; Public Pages Use an Exact-Match RPC

**Decision:** `upload_tokens` loses `anon_select_upload_tokens` (anon SELECT, `USING true`) and `authenticated_all_upload_tokens` (any signed-in user, ALL). Direct table access is now service role (edge functions) plus admin/oracle/staff via `is_staff_or_admin_user()`. The tokenized pages `rentals/verify.html` and `rentals/w9.html` call `get_upload_token(p_token)`, which returns only the matching row's type, used/expiry state, holder IDs and first/last names. It returns used and expired rows so the pages can show the right message. Associates and residents who start their own ID check mint a token through `request_my_identity_upload_token()`, which always binds the token to the caller's own `app_users` row.

**Why:** Each token is a bearer credential for submitting someone's W-9 (SSN/EIN) or photo ID. Anyone with the public anon key could list every unused token and submit documents as another person. Self-service minting goes through an RPC and not an own-row INSERT policy because an INSERT policy would let the client pick `person_id`, `token_type` and `expires_at`.

### 2026-09-29: Apply Page Landing Telemetry and Daily Digest

**Decision:** `/rentals/apply/` records a `view` on load and `form_started` on first keystroke into `page_events`, through the `track_page_event()` RPC. The `apply-page-digest` function emails alpacaplayhouse@gmail.com at 8 AM Central with yesterday's visitors, how many started the form, inquiries, full applications, top traffic sources, and a 7-day trend. Visitors are counted by a random per-tab id kept in `sessionStorage`. Only the referring site's host and UTM tags are kept. Staff visits and staff test mode are excluded. Step-2 visits (the continue link from email) are counted separately from new landings.

**Why:** We had no way to see how many people reach the application page versus how many inquire, so we couldn't tell whether a slow week meant low traffic or a form problem. Writes go through a validated RPC, not an anon-insertable table, in line with the recent move away from open anon table access. No persistent visitor id, IP, or full URL is stored, so the telemetry holds no personal information.

### 2026-10-03: No Associate Payout Without a W-9 On File

**Decision:** Every path that pays an associate (`stripe-payout`, `paypal-payout`, and the nightly/8 PM `pay-pending-associates` run) refuses to pay unless `associate_profiles.w9_status = 'submitted'`, alongside the existing ID-verification gate. The nightly run reports these as `skipped: 'w9_missing'` instead of silently dropping them. Associates fill the W-9 themselves from a banner on the Work Tracking Payment tab, which mints their own link through `request_my_w9_upload_token()` (reuses an open link, 14-day expiry). Returning from Stripe Connect onboarding prompts for the W-9 as the last step.

**Why:** Stripe Express onboarding collects tax details inside Stripe, but the platform cannot read them back through the API, and PayPal/other methods collect nothing. W-9s were only sent by hand, so associates were being paid with no W-9 on file (two of six paid in 2026). 1099-NEC reporting needs the payee's TIN on our side; collecting it before the first payout is the only point where it reliably happens.

### 2026-10-04: Payroll Cron Failures Are Alerted From Postgres, Not From the Functions

**Decision:** Every payroll pg_cron job calls `public.payroll_cron_post()`, which records the pg_net request id in `payroll_cron_requests`. An hourly SQL watchdog (`payroll_cron_watchdog()`, cron `payroll-cron-watchdog`) copies each response and emails ADMIN_ALERT_EMAILS directly through Resend when a call returns non-2xx, times out, or gets no response. The Resend key for this lives in Vault (`resend_api_key`). The watchdog never goes through an edge function or `payroll_cron_bearer()`.

**Why:** From 2026-09-29 to 2026-10-04 every pay-pending-associates cron call got 401 because the Vault service key was stale. The function rejected the calls before its own alert code could run, and pg_cron reported success. Any alert path that shares the payroll bearer fails along with the thing it is watching. `net._http_response` has no URL and is purged after about 6 hours, so the request id must be captured when the call is made, and the check must run hourly.

### 2026-10-09: Device Credentials Are Staff-Only, Including Kiosk RPCs

**Decision:** Direct access to Google TTS, LG, Anova, Govee, Nest, Home Assistant, weather, Vapi, and Tesla credential tables requires staff/admin/oracle identity. Server workers keep service-role access. The Home Assistant kiosk RPC also checks the caller and rejects anonymous callers and non-staff accounts. Printer check codes join proxy secrets as server-only columns. Existing Stripe/PayPal/Telnyx/Spotify secret-column restrictions stay server-only; publishable payment configuration remains public.

**Why:** Row-level security alone was insufficient: permissive policies let ordinary accounts read device tokens, LG had an anonymous read path, and a SECURITY DEFINER kiosk RPC bypassed Home Assistant's table policy to return the full token publicly. Restricting the real database and RPC paths protects secrets even if someone skips the UI. Public kiosk HA chat and direct weather displays now require staff authentication or a future server proxy; they must not receive service credentials to regain functionality. Browser roles also lose TRUNCATE, which bypasses row policies.

Rental invitation bearer tokens are also staff-only in the raw table. The public listing uses `validate_rental_access_token(token)`, which returns only a boolean for the supplied token, preserving invitation links without exposing the token inventory.

### 2026-10-09: Identity Documents, Payouts and Signed Leases Are Not Public

**Decision:** `identity_verifications` is staff-only, except that a signed-in user can read their own row. `payouts`, `payment_reminders`, `vehicle_rentals`, `event_payments`, `signature_audit_log` and `payout_time_entries` are staff-only. Anonymous visitors can still read assignments, lease/event templates and printer devices, but only staff can write them. Todo, work-group, schedule and permit tables need a signed-in user to write. `system_commands` and `sonos_health_samples` now have RLS, and only server writers can write to them. Nobody outside staff can list, overwrite or delete files in the `lease-documents` bucket. Existing public lease links still resolve by exact path. ID photos were moved to new storage paths so that every earlier signed link stopped working.

**Why:** An anonymous visitor could read driver's licence data and year-long signed links to the licence photos. They could also rewrite payouts and assignments, and list, replace or delete signed leases. Applicant-facing flows (rental apply/status, host-event, waiver, `people`) still allow anonymous access. Each needs a token-scoped RPC before its table can be closed.

### 2026-10-09: Public Pages Reach Personal Data Only Through Scoped Functions

**Decision:** The anonymous key cannot read or write `people`, `rental_applications`, event requests, waivers or rental payments. Public pages (apply, application status, host an event, book, waiver, contact, hall kiosk/TV) each call a SECURITY DEFINER function. The function takes the visitor's own identifier (application link, status token, email for current residents, new request id), touches only that record, and returns only the fields the page shows. Square's card form gets its public app and location ids from `get_square_public_config()`. Access tokens never leave the server.

**Why:** The anonymous key is public, so any table it can read is readable by everyone. 83 people's contact details and 42 applications, including their signing tokens, were exposed. Scoped functions keep the public flows working without exposing any table.

### 2026-10-17: The Anon Key Never Triggers a Scheduled, Payout or Email Function

**Decision:** Every edge function that runs on a schedule, pays someone or sends email checks its caller in code. Scheduled jobs call `public.cron_post()`. It still sends the public anon JWT so the gateway accepts the call, and it adds `X-Cron-Secret` from Vault (`schedule_cron_secret`, equal to the edge secret `SCHEDULE_CRON_SECRET`). Functions opt in with `requireCronOrRoles()`, and admin/oracle can still run them by hand. Payroll jobs keep `payroll_cron_post()` with the service key. The cron secret is not accepted by payout or messaging functions. `send-email` accepts any type from other functions and from admin/oracle/staff. Everyone else may send only `contact_form` (anonymous) or `access_request` (signed in), and those always go to the house inbox with no custom sender, subject, cc or bcc. `vapi-server` requires Vapi's `X-Vapi-Secret`. Rotate the cron secret with `scripts/rotate-cron-secret.sh`.

**Why:** The anon key ships in the site's JavaScript. With `verify_jwt` alone, anyone could run payroll checks, digests and reminders, send mail from our domain to any address, or look up a caller's name by phone number. A secret kept in Vault keeps those values out of `cron.job` text and leaves the service key out of every cron job that isn't payroll.

### 2026-10-17: Rental Dates + Notes API for External Agents (Meta Muse)

**Decision:** External agents read rental start/end dates through a read-only `rentals` resource on the existing `api` gateway, and attach free-text notes through `rental_notes` — not through a new edge function or raw `assignments` access. `rentals` normalizes space bookings (Airbnb + direct) and vehicle rentals into one shape and states, per rental, whether `end_date` is a real move-out (`fixed`) or the end of an initial term that rolls month-to-month (`month_to_month`), or that we don't know (`unknown`). An explicit `assignments.end_behavior` column overrides inference. Notes attach to the booking row (not the person) so they work for nameless Airbnb guests. Agents authenticate with a scoped, hashed `X-API-Key` stored in Bitwarden (`AlpacApps API — Meta Muse Agent`), never the service role key. All APIs are documented on one page: https://alpacaplayhouse.com/api/.

**Why:** Most direct-tenant assignments predate the application flow, so `notice_period` is often missing; inventing an answer would have an agent treat a rolling lease as a move-out (or vice versa), so the API reports `unknown` and an admin can set `end_behavior` explicitly. Airbnb's iCal feed gives no guest names and all Airbnb bookings share one generic "Airbnb Guest" person, so the booking is the only stable thing a note can attach to — and `airbnb-sync` updates bookings in place by `airbnb_uid`, so notes survive date changes when a guest extends. Keeping it in the gateway reuses API-key scoping, permission levels, and usage logging.


### 2026-10-19: Verify Pages Publishing for Muse

**Decision:** Publish the committed static snapshot through the existing release workflow using GitHub Pages Actions. Serialize releases, deploy after the CI version commit, support manual deployment retries without version changes, and verify public deployment metadata, version.json, and every Muse HTML page against the artifact bytes. Muse publishes under `muse/<project>/index.html`.

**Why:** Muse pushed valid pages while the legacy Pages builds failed or remained inconsistently queued, leaving the public site on an older release. Git push success is insufficient proof of publication. A single release/deploy workflow and a bounded public content check make failure visible and allow retry without dummy commits. GitHub service failures remain possible.

### 2026-10-21: Leases Have No Early Termination by Default

**Decision:** The standard residency lease (`lease_templates`, "Alpaca Playhouse Residency Lease" v4) no longer lets the tenant end the lease early with a prorated refund. Unless a lease's Additional Terms say otherwise, rent for the full term is due, prepaid rent is not refunded on early departure, and a month-to-month lease ends only with the notice set under Lease Term. The two-business-day refund line now covers only rent paid past the lease's actual end. One-off leases are pinned per application with `rental_applications.signing_lease_template_id`, and the admin PDF now uses the pinned template too, so the reviewed PDF matches what the tenant signs.

**Why:** The v3 clause ("Tenant shall have the right to terminate this Lease before the end of the Term. Any payments will be prorata refunded") contradicted fixed terms and notice deadlines, such as Curran Flanders' Fuego + Skyloft lease, whose renewal depends on notice by Nov 16. Exceptions belong in Additional Terms for that one lease, not in the default.


### Polish sovereign AI infrastructure playbook (2026-10-21)

**Decision:** Publish the English plan followed by a full Polish version at `/rahulio/pages/polishdc/`, with a compatibility redirect from the requested `/rahulio/page/polishdc/`. Keep the business infrastructure-led, distinguish sourced market evidence from assumptions, and expose an editable reserved-capacity economics model.

**Why:** The reader is evaluating a Polish/EU sovereign AI capacity business. National investment announcements do not establish a startup's addressable shortage, and modular hardware deployment claims omit site readiness. A bilingual evidence-led plan with explicit purchase gates and costs makes the opportunity reviewable before committing capital.

### 2026-10-21: Payment Due Within 24 Hours of Signing

**Decision:** The lease-signed email (process-signature) now asks for payment within 24 hours, with the deadline in Texas time, "to hold your reservation." The amount is the reservation deposit when one is set. Otherwise it is the first rent payment (`move_in_deposit_amount`) plus the security deposit, less a paid application fee. It no longer falls back to one month's rent when the reservation deposit is $0. Prepaid stays (`require_deposit = false`) and confirmed deposits get no ask. Signing also sets `deposit_status = 'requested'`. The email no longer states a monthly rent, since some leases have several rates. In the admin Deposits tab, a hand-set move-in amount is shown as the first payment instead of being prorated.

**Why:** Payment should be locked in right after the tenant commits. The old fallback would have asked Curran Flanders for a $995 "reservation deposit" when he owes $600 + $750. Nothing yet releases a reservation automatically when the 24 hours pass; that is a separate change.

### 2026-10-21: The 24-Hour Payment Deadline Reminds and Alerts, Never Cancels

**Decision:** `deposit-deadline-check` runs hourly (`public.cron_post()`, job `deposit-deadline-check-hourly`). For a signed lease whose payment is still `requested` (not archived, `require_deposit` not false), it emails the tenant one reminder 4 hours before the payment deadline and emails alpacaplayhouse@gmail.com one digest once the deadline passes, listing each overdue tenant, the amount and the staff link. It never cancels or releases a reservation; staff decide. The deadline is `payment_deadline_at` when staff set one (the same date the lease-signed email shows). Otherwise it is 24 hours after the later of `deposit_requested_at` and `agreement_signed_at`, so a deposit requested before signing still gets the 24 hours the email promised. The tenant reminder goes out only before the deadline; once overdue, only the house is told. Items already marked paid are left out of the amount, and a lease with nothing left to pay is skipped. `payment_reminder_sent_at` and `payment_overdue_alert_sent_at` make each send fire once, and a stamp older than the clock start is ignored so a re-request gets its own reminder. POST `{"dry_run": true}` as admin to see who would be contacted.

**Why:** The signed email says payment is due within 24 hours "to hold your reservation", but nothing followed up. Cancelling automatically would lose tenants over a late bank transfer, so the system only makes sure both sides know the deadline passed.


### Validate sovereign GPU capacity spreads (2026-10-22)

**Decision:** Replace the Polish DC page's hypothetical tenant-count economics with dated provider availability evidence, explicitly qualified competing offers, an editable full-cost GPU-hour model, and a staged commercial validation playbook for a founder who assembles partners and contracts. Archive selected public availability observations alongside links to the live source.

**Why:** A provider's transient shortage and a public cloud list price do not establish an executable margin. Hardware equivalence, paid occupancy, contract duration, financing, service obligations and sovereignty requirements determine whether assembling compute, colocation and power creates value. The founder should validate a matched transaction before purchasing equipment.


### Polish DC prospect and partner shortlist (2026-10-22)

**Decision:** Add ten potential customers and ten supply or operating partners to the existing English/Polish page, with cited public contact routes, specific fit and qualification gaps, and personalized draft messages. Keep drafts expandable and copyable; no outreach is sent by the page.

**Why:** The validation campaign needs concrete organizations and useful first questions. Verified AI activity or a published infrastructure service establishes relevance, not buying intent, spare capacity or partnership agreement. Named people are included only with sourced professional context; otherwise the page specifies a routing role.


### 2026-10-24: Email Never Settles Money or Runs Agents on Its Own

**Decision:** Payment emails to payments@ are parsed only when Resend reports DMARC pass and the From domain is a known payment provider (the receiving bank for Zelle, or Venmo, PayPal, Square/Cash App, Coinbase). A matched deposit becomes an admin confirmation link (`confirm-deposit-payment`), and a matched rent or other payment is written to the ledger as `pending`. Nothing from email is marked paid until an admin confirms. Payment emails forwarded by hand (From is the forwarder's own address) are no longer parsed; admins get an "unverified, not recorded" notice and record them manually. Tasks emailed to claude@ always start in `review`, whoever sent them. pai@ and alpaclaw@ answer only DMARC-verified senders whose address matches an app user exactly; everyone else gets a fixed reply with no AI call. Phone calls (Vapi) need the server secret and can no longer unlock vehicles, read the vault or change data, because caller ID can be spoofed.

**Why:** The From header and an email body are written by the sender. Treating them as proof let anyone record a payment or queue work on the house machines. A short admin confirmation step costs little compared with a wrongly released deposit or move-in.

### 2026-10-27: Each Muse Publishes From Its Own Repo

**Decision:** Muse pages move out of `rsonnad/alpacapps` into one repo per Muse (`rsonnad/muse-rahulio`, `rsonnad/muse-sonia`). Each Muse holds a writable deploy key for its own repo only. The release workflow pins each repo's `main`, copies `muse/<project>/` files into the Pages artifact according to `muse-sources.json`, and verifies them publicly. A scheduled check publishes Muse changes within about 10 minutes. Supabase secrets moved from repo secrets to a `release` environment limited to `main`, and `main` blocks force-push and deletion.

**Why:** A deploy key on alpacapps could write the whole repo: workflows, other people's pages, every branch. Any branch workflow could also read the Supabase service role key. GitHub cannot limit a deploy key to a folder or a branch on a public repo, and cannot tell two deploy keys apart, so per-Muse branches would not have kept the two Muses apart. Separate repos make "only its own content" a hard limit and take Muse out of alpacapps' Actions and secrets entirely.


### 2026-10-30: Voice Controls One Room at a Time

**Decision:** An Alexa or Google command may change lights in only one room. The `alexa-room-guard` service on Alpuca undoes any single voice command (or Alexa routine) that touches lights in more than one room, a few seconds after it lands, and posts an HA notification. Govee segment entities are no longer exposed to Alexa or Google, and new HA entities are no longer exposed automatically.

**Why:** Alexa repeatedly sent one command to ~170–190 lights in 15 rooms: red at 1:34 AM on Oct 28 and Oct 30, white, and all-on/all-off several times a day. Nobody could tell from HA who said it. The Oct 24 fix only added logging, so it came back. Undoing multi-room commands stops whole-house changes regardless of who is speaking. The cost: "Alexa, turn off all the lights" no longer works. The lights change for a second or two and then come back. Room commands and the existing per-room routines are unaffected.

### Stripe balance email recipient detail (2026-11-04)

**Decision:** Include every Stripe debit since the last delivered balance report, with recipient, amount, currency, status, date and transaction reference. Include all outstanding Stripe payout records regardless of age, resolve associates through their profile IDs, and include bank payouts, refunds and Stripe fees. Paginate every source and fail visibly if any source is unavailable. Keep both HTML and plain-text versions complete. Pending outgoing activity also triggers the daily report when balances are unchanged.

**Why:** A balance delta alone does not explain who received money. Stripe's pending balance represents incoming settlement, while a completed Connect transfer does not prove bank delivery. Label pending app confirmations explicitly and avoid combining them with transferred amounts into a misleading total. A protected preview supports verification without sending email or advancing the report snapshot.

### 2026-11-04: Guests Can Have Their Own AI Assistant Fill the Event Request

**Decision:** The host-event form (`/rentals/hostevent/`) has a "Let my AI assistant fill this out" link, the same mechanic as Spotka's "Let my AI assistant onboard me". A tap mints a key (expires in 3 days) and shows server-written paste-in instructions. The guest pastes them into Claude, ChatGPT, Gemini, Grok or another assistant, which asks them the questions and saves confirmed answers through `event-request-agent` (REST `do=` verbs, or MCP at `/mcp`). The page polls the draft and fills the form as answers arrive. The assistant writes only a draft (`event_request_drafts`): it cannot tick acknowledgments, apply a partner code, pay or submit.

**Why:** Many guests already plan events with an assistant that knows the details. Letting it ask the questions saves typing while the guest stays in charge of the parts with consequences (agreeing to house rules, paying). The assistant API uses the same field whitelist and validation as the chat panel (`_shared/event-intake-fields.ts` mirrors `event-intake-voice`).

### 2026-11-05: Short-Term Car Rentals — Renter Fills In, Then Signs

**Decision:** Car rentals for a fixed number of days (e.g. Sloop, 10 days, $495) use a separate agreement template, `vehicle_rental_short`: fixed pickup/return times, one total price due before pickup, optional FSD add-on, no deposit, the Owner's insurance with a renter damage deductible (default $1,000). The owner creates the `vehicle_rentals` row with the terms and an intake token and texts the renter `rentals/car/?t=<token>`. The renter enters legal name, contact, address, date of birth, license number and license photos; the agreement is then rendered, frozen and signed on the existing `rentals/signing/` page. The signed copy shows only the last 4 of the license number and no date of birth, because executed agreements are stored in a public bucket. Full values and the photos stay staff-only (`vehicle_rentals`, private `identity-documents` bucket).

**Why:** Short rentals are arranged over chat, often before the owner has the renter's email or address, so the renter has to supply their own details. Reusing the monthly pipeline's freeze-at-send and audit trail keeps the same signing guarantees. A separate template type means the monthly agreement (deposit, auto-renew, renter-bought insurance) is never picked up by mistake.

### 2026-11-10: Mistiq Is Published With the Site

**Decision:** The Pages deploy packages the whole committed tree, including `mistiq/`. The `':!mistiq'` exclusion in `.github/workflows/bump-version-on-push.yml` is removed from both the upload step and the verification step.

**Why:** The 2026-10-19 move to workflow-based Pages deploys left `mistiq/` out of the artifact, so every `https://alpacaplayhouse.com/mistiq/` URL (home, jobs, apply, all languages) returned 404. Nothing recorded that as intended, and the Mistiq pages name those URLs as canonical. "Exclude `/mistiq/` from AlpacApps work" means don't restyle or refactor it with the rest of the app, not don't host it.

### 2026-11-13: UDM Pro Reachable From Claude Duet Through a Curated MCP Bridge

**Decision:** Claude Duet (and claude.ai or any MCP client) reaches the UDM Pro through `scripts/unifi-mcp`, a small MCP server on ALPUCA published at `https://unifi-mcp.alpacaplayhouse.com/mcp` by its own Cloudflare tunnel. Clients sign in with OAuth (the owner pastes a bridge key on the bridge's own authorize page, same shape as the Bridgit relay) or send the bridge key as a Bearer token. The UDM login stays on ALPUCA. The bridge reads and writes, but only through named tools: port forwards, client block/unblock/reconnect/alias/fixed IP, switch and AP restarts (never the gateway), and firewall rules. UniFi OS users, firmware, backup/restore, reset, controller settings and Wi-Fi passphrases are not reachable, reads redact secrets, and every write is audit-logged.

**Why:** Duet is a hosted app. It can't hold a UDM password, and connectors sign in with OAuth, so a UDM "login token" can't simply be handed to it. Pasting the Super Admin password into a chat would put full network control in a transcript. A fixed tool list gives Duet the everyday changes the owner asked for (read and write) without a generic passthrough that could change admin accounts or remote access. Its own tunnel keeps the shared alpaca-cam tunnel (ssh, HA, cameras) untouched.

### 2026-11-18: Weekly Reminder When an Associate Is Short of a Monthly Minimum

**Decision:** `associate_profiles.monthly_min_hours` sets a minimum number of hours per calendar month (Central time). Justin Gilbertson's is 12. The `monthly-hours-reminder` edge function runs every Friday at 23:00 UTC (5pm CST) and emails the associate, cc rahulioson@gmail.com, when the hours logged this month plus the hours still scheduled after today come to less than the minimum, or when logged hours are behind a steady pace (minimum × day of month ÷ days in month), even with shifts scheduled. The email states hours logged, hours still needed by month end, the remaining scheduled days and how many more hours to add to the schedule. It sends through the `custom` email type, which is already auto-approved.

**Why:** The owner asked for a weekly end-of-week reminder sent only when he isn't on track. The pace check was added the same day at the owner's request: scheduled shifts can be removed or missed, so a schedule that looks enough on paper isn't counted as on track. When the schedule already covers the gap, the email asks him to work those shifts rather than add more. Keeping the minimum on the profile lets other associates get one without code changes.

### 2026-11-18: Schedule Changes Leave an Append-Only Audit Trail

**Decision:** Every insert, field change and delete of an `associate_schedules` row writes a `schedule_edits` row (trigger `fn_audit_schedule_edit`), recording who made it (`edited_by` = the editor's `auth.uid()`, `edited_via` = request role) and when. `schedule_edits.schedule_id` no longer has a foreign key, so a deleted shift's history stays. Signed-in users can read the log but can't write, change or delete it; only the trigger writes. No-op re-saves from the week editor are not logged and no longer bump `modification_count`.

**Why:** The owner couldn't tell whether a removed shift had ever been scheduled, or who removed it: cleared shifts are hard-deleted, the old trigger only logged field-changing updates, and the cascading foreign key erased history with the shift. The weekly schedule email was the only evidence. Schedule changes affect pay and the monthly-minimum reminder, so they need to be traceable.


### 2026-11-24: Associate Purchase Reimbursements

**Decision.** Associates request reimbursements from the clock card in Work Planning. Each request requires an amount, purchase date, description, and one to five private photo or PDF receipts. The space is optional. Admins review requests in Accounting and either record a completed payment or decline with a reason. Recording a payment creates a linked ledger expense.

**Why.** Associates can find the form where they already report work. Tracking purchase expenses separately from hours keeps them out of automatic wages and gives both the associate and the reviewer a record of the outcome.

### 2026-11-24: Automatic Associate Reimbursements

**Decision.** A new reimbursement immediately queues a review email to Rahul. Its link opens that request in signed-in Accounting, where an admin can delay automatic payment until an admin releases the hold. After the email service accepts the notice, the request waits at least 24 hours and then follows the associate's configured payroll cadence and Stripe eligibility. The transfer creates its own ledger expense. Earlier requests stay in the manual workflow. An admin can hold a newer request to record an off-platform payment.

**Why.** The review window gives the admin time to inspect receipts or pause a questionable purchase. A durable transfer claim keeps automated payouts and manual recording from racing and leaves uncertain Stripe outcomes available for reconciliation.

### 2026-11-25: Automatic Reimbursements Show Their Pay Date

**Decision.** A pending automatic reimbursement no longer says "Pending review". The associate's Work Planning history and Accounting both show "Pays automatically on <date> unless an admin holds it", with the date of the first payroll run after the 24-hour review window that matches the associate's cadence (8pm Central for instant payout, the nightly run for daily, the payout weekday for weekly). Held claims say "Payment on hold", a started transfer says "Payment in progress", an associate without complete Stripe setup sees that setup is still needed, and only older manual claims keep "Pending review". The date logic lives in `shared/reimbursement-timing.js` and mirrors `claim_reimbursement_transfer`.

**Why.** "Pending review" read as "someone must approve this", so a claim that was going to pay on its own looked stuck (Amber's $155.82 claim, 2026-11-25). Showing the date makes it clear no action is needed unless an admin wants to hold it. The native Android and iOS apps have no reimbursement screen, so they need no change.

## Multi-party e-signing (2026-11-29)

**Decision:** Agreements needing several signatures use one frozen document with a separate link per signer (1-8), including the landlord, who signs like everyone else. Tables `document_signings` / `document_signers`, page `rentals/cosign/`, code in `supabase/functions/_shared/multi-signing*.ts`. It is served by `process-signature` (requests carrying an `action`). A third party such as an HOA can get one signed form as a PDF, never the whole agreement, and only wording that appears in the signed document.

**Why:** The rental flow takes one tenant signature, pre-applies the landlord's, and renders from the standard template. The project is at its Supabase edge function limit, so this lives inside the existing signature function instead of a new one. There is no admin screen yet: signings are created with the `send` action.

## Shared space links preview the space itself (2026-12-01)

**Decision:** A Cloudflare Worker (`cloudflare/rentals-og/`, route `alpacaplayhouse.com/rentals/*`; it acts only on the rentals page itself) rewrites `<title>`, the description and the `og:`/`twitter:` tags with the space's name, rates, description and primary photo when the URL carries `?space=<slug>` or `?id=<uuid>`. It serves the same HTML to everyone, looks the space up with the public anon key (archived spaces excluded), and passes the page through untouched on any miss or error. Hidden (`is_secret`) spaces still preview, since their link is shared on purpose.

**Why:** GitHub Pages serves one static `rentals/index.html`, and link crawlers don't run JavaScript, so every space link previewed as the generic rentals page. The Share button now shares that plain URL. The older `share-space` edge function could not fix it: Supabase now serves edge-function HTML as `text/plain` with a sandbox CSP, and its `og:url` pointed at `/spaces/`. Following the `bot-feedback` precedent, a Worker on one route is the smallest piece of server-side code that works for the plain URL people actually copy.

## Tesla poller: per-vehicle cadence (2026-12-03)

**Decision:** The Tesla poller (`tesla-poller/worker.js`, Hostinger `tesla-poller.service`) checks every minute what is due and polls Casper and Sloop every 5 minutes and every other car every 20 minutes. The fast list is configuration, not code: `TESLA_FAST_VEHICLES=Casper,Sloop`, `FAST_INTERVAL_MS`, `SLOW_INTERVAL_MS` and `TICK_MS` in `/opt/tesla-poller/.env`, matched case-insensitively against `vehicles.name`. Idle ticks make no API or DB calls, at most one cycle runs per fast interval, and the 90%/97% WARN/CRIT throttles still cap whole cycles.

**Why:** The owner asked for fresher data on Casper and on Sloop (short-term rentals) and accepts slower updates on the rest. An env var was chosen over a `vehicles.poll_interval_minutes` column because every other poller setting lives in `.env`, it needs no migration, and `vehicles` also holds non-Tesla rows. Cost: one Tesla vehicles-list call covers every car, so a 5-minute cadence means 288 list calls a day (~8,900 a month) before any `vehicle_data` calls. On November's mix that projects to ~12,800 calls a month against the 10,000 cap, so WARN (9,000) is expected around the 22nd of each month, after which every car drops to one cycle per 6 hours. The cap was left alone: raising it is the owner's spending decision.

## Tesla poller: 15-minute history on a 4,000-call budget (2026-12-03)

**Decision:** Supersedes "per-vehicle cadence" above. The poller runs one cycle every 15 minutes: one vehicles-list call per account, which shows each car's online/asleep/offline state without waking it. Casper, Sloop and Brisa Branca get a history row in testel every cycle. A row is `observed` when vehicle_data was fetched that cycle, `carried` when the car is asleep or offline (it can't move while asleep, so the last fix is repeated), and `unverified` when the car is awake but wasn't fetched. `location_fix_at` says when the coordinates were really read. Cygnus gets one vehicle_data a day, only while Tesla already reports it online. Delphi and Kimba get none. vehicle_data is paced from what's left of a monthly target of 4,000 total calls, with priority: last seen driving, then woke since its last fix, then awake and parked with a fix more than 2 hours old. Asleep and offline cars are never fetched or woken. At 90% of a 5,000 safety cap, vehicle_data stops but rows continue.

**Why:** Rahul asked for 15-minute location history without big gaps, while cutting usage to 4,000 calls a month for just these three cars plus a daily Cygnus check. The old poller only wrote a row after a full fetch, so it covered 5–15% of 15-minute slots, with gaps up to 51 hours. Carried rows close those gaps at zero API cost. Tesla bills every request below HTTP 500, including 408 from a sleeping car, and says vehicle_data "should never be polled regularly". The list call alone is about 2,980 a month, so about 930 a month are left for data fetches. Fleet Telemetry (the car pushes its location) would be cheaper per update, but it needs a self-hosted mTLS server and a paired virtual key on each car, so it is deferred.

## Tesla poller: Brisa Branca priority tracking + on-site status (2026-12-18)

**Decision:** Extends the 15-minute history above. `TESLA_PRIORITY_VEHICLES` (default Brisa Branca, vehicles.id 6) is fetched every 15-minute cycle while Tesla reports her online. After a fetch shows her parked, the next fetch waits 30 minutes (`PRIORITY_PARKED_RECHECK_MS`) so she can fall asleep, and a sleeping car can't move. These fetches come from a separate, explicit monthly reserve, `TESLA_PRIORITY_DATA_BUDGET` (default 450), spread evenly over the Chicago days left in the month, with unused days rolling forward. They are tagged `metadata.priority=true` in `api_usage_log` and left out of the shared pacing, so Casper, Sloop and Cygnus keep their cadence. When the day's reserve is spent, Brisa falls back to the normal tracked rules. Every testel row now has `site_status` (`on_site`/`off_site`), derived from its own latitude/longitude using a 150 m geofence around the Playhouse parcel centroid (30.131046, -97.460232). The poller also logs arrivals and departures as `Site transition`.

**Why:** Rahul needs to see in near real time whether Brisa is at the Playhouse while her driver is clocked in. On 2026-12-18 she was parked in Austin during an open shift, and the paced poller could leave an awake, parked car unfetched for 2 hours or more. The 450 default keeps target plus reserve (4,450) under the 4,500 WARN line, so it adds no spend beyond the existing 5,000 cap. Full 15-minute coverage of a car online all day would need about 3,000 more calls a month, and the cap would have to rise to about 7,800. That is Rahul's spending decision, made by changing the two env values. `site_status` lives on the snapshot row because the row's coordinates are the single source of truth, so arrival and departure times come straight from the history and no separate event table is needed.


## Rent check reads live lease records (2026-12-03)

**Decision:** The owner rent digest no longer reads the hand-kept `rent_watch` list. It reads the view `current_renters`, built from lodging assignments, car rentals and a `property_leases` table for other properties (Sharingwood). Renters join when their record starts and drop off a month after it ends. A second view, `renter_gaps`, names records that look like a tenant but can't be checked: a prospect past move-in, an active stay with no rent amount, a signed lease with no rental record. The digest lists those every day until they are fixed. Deposits and fees never count as rent.

**Why:** The hand-kept list missed tenants (Curran in Fuego) and needed editing whenever someone moved. The owner wants a query against live data that covers both lodging and cars.

## Associate work-summary emails: signed-in sends, server-chosen recipients (2026-12-03)

**Decision:** The clock-in and clock-out summary emails (`work_clockin_summary`, `work_checkout_summary`) are sent from the associate's browser with their own session token, not the anon key. `send-email` accepts these two types from a non-staff caller only when `data.time_entry_id` belongs to that caller's associate profile. It ignores the browser's `to`, subject, sender, cc and bcc, and fills in the associate's email from their account. A secret, `WORK_SUMMARY_DELIVERY`, decides who receives them: unset or `off` sends nothing (200 `delivery_disabled`), `archive` sends to alpacaplayhouse@ and alpacaautomatic@ only, `all` adds the associate.

**Why:** The Oct 17 security change (anon key may only send the contact form) made both sends fail with 401, and the app hid the error, so the owner stopped getting Justin's daily notes and photos after Oct 16. Adding the types to the anon allow-list would have reopened the open-relay hole; tying them to a signed-in user and an entry they own does not. The switch starts closed because nothing goes to an associate until Rahul has approved a [PREVIEW] (standing order 2026-11-27).

## Work-evidence analysis gates associate pay (2026-12-18)

**Decision:** A per-associate flag, `associate_profiles.work_evidence_analysis_required` ("Require photo & work-description analysis before pay", toggled on the associate card at /staff/worktracking.html), makes every submitted work day prove itself before it is paid. At clock-out the associate is told: "Your work-done description and photos must be proper and readable before pay is sent." The per-day work-done field is the existing `time_entries.description`. An empty one still saves, so nobody is trapped clocking out, but it fails analysis. The `work-evidence-review` edge function uses Gemini vision, the same pattern as event-photo-review. It requires at least one photo for the day, clear photos that show the described work, and a readable, specific description. It runs at clock-out, on description edits and on photo changes, with a 5-minute cron backup. Each verdict is stored in `work_evidence_reviews` with readable reasons. The pay hold uses the existing `payment_status`: any verdict but `clear` (including "not analysed yet") holds the entry at `pending_review`, and `clear` returns it to `unpaid`. All payout paths skip `pending_review`, and a trigger on `payout_time_entries` refuses to claim a held entry. When a verdict is unclear or missing, the same run emails the associate (`work_evidence_fix_request`). The email names the date and the reasons and links to that entry. It goes out once per verdict change. Turning the flag on is not retroactive; turning it off releases holds. A flagged associate must upload photos even if they chose "Photos Not Relevant". *(Amended the same day by "Check-out completeness gate" below: the gate now covers every associate, "Photos Not Relevant" is respected, and turning the flag off drops entries back to the completeness check instead of releasing them.)*

**Why:** Rahul wanted paid days to be checkable from the record itself, and wanted associates told right away, not on payday, when a day's record isn't good enough. Using the existing `pending_review` state and the existing payout-claim table means no new payment state that some payout path could miss. Unflagged associates never get a `work_evidence_status`, so nothing changes for them. Enforcement sits in the database, so a stale page or a direct API write can't skip it. The fix-it email type starts behind the existing approval gate, per the 2026-11-27 standing order that nothing new goes to an associate until Rahul has approved a preview. One "Approve All" click makes it immediate from then on.

## Check-out completeness gate: not ready to pay until complete and verified (2026-12-18)

**Decision:** Rahul: "When they submit check out, if there is no description of work and no photos, give them a note that process is incomplete and pay will be processed after completion and review. Then don't mark it as ready to pay until we have it and it has been verified." The instruction is unqualified, so the completeness gate applies to **all associates**, not only flagged ones.
- **Scope switch, one place:** SQL function `public.work_evidence_completeness_applies(associate_id)` in `20261218_work_evidence_analysis.sql` (section 4b). It returns `true` (all associates). To narrow back to flagged-only, change its body to `SELECT public.work_evidence_required(p_associate_id)` and run the one-off release `UPDATE` written in the comment above it. The triggers, the edge function and the UI all follow from it: the DB sets `work_evidence_status` only on gated entries, and the function and pages act on that.
- **Incomplete** means no work description, or no work photos for the day. Photos don't count as missing when the associate chose "Photos Not Relevant" for that session; the description is still required. This is now also respected in the flagged AI analysis: a no-photo, not-relevant session is judged on the description alone.
- **At check-out:** clock-out always completes. If the entry is incomplete, the check-out confirmation shows "Process incomplete: pay will be processed after completion and review.", then "Missing: work description / photos", with **Add work description** (the same edit modal the fix-it email link opens) and **Add photos** (Photos, filed under that date) buttons. The same note stays on the entry in History until it's complete. A complete check-out shows the normal confirmation.
- **Ready to pay** only when complete **and** verified. Flagged associates need a `clear` analysis verdict. For unflagged associates, completeness plus the existing deterministic checks is the verification: description present and not gibberish or too short, and at least one photo that opens (unless "Photos Not Relevant"). No model is called. Until then the entry sits at `payment_status = 'pending_review'` through the same trigger, payout guards and claim backstop. The hold lifts automatically on the same re-check path (edit and photo triggers, the immediate client call, the 5-minute scan).
- Admin `/staff/worktracking.html` shows "Incomplete at check-out: missing …" above the recorded reasons.
- Unflagged incomplete entries also get the existing fix-it email. Its approval gate is unchanged (still Rahul's pending decision).
- Turning the per-associate analysis flag **off** now re-queues that associate's non-clear entries for the completeness check, rather than releasing them.

**Why:** Rahul asked for the note at the moment of check-out, not only later by email, and for nothing to reach "ready to pay" until it's complete and checked. Reusing `work_evidence_status` / `pending_review` means every payout path that already respects the hold respects this too, with no parallel state. Putting the scope in one SQL function means Rahul's "all associates" choice can be narrowed by editing one function body, if it turns out too broad. The 60-day backfill suggests it will matter: Ike Tosh and Amber Coleman entered no description on any of their 41 entries.

## Tenant rent reminders, preview-first (2026-12-03)

**Decision:** Tenant rent reminders run as mode `tenant_rent_reminders` of payment-overdue-check, driven by the view `current_renters`. A friendly note goes out on the due date at 6 PM Central, then reminders 1, 3, 5 and 7 days late. Every email goes to the owner as a [PREVIEW] unless that renter has `send_to_tenant` set in `rent_reminder_settings`. The scheduled run also passes `preview_only`, so a real tenant send needs both switches. Other-property leases (Sharingwood) and renters with a `skip_reason` are left out.

**Why:** The owner reviews every outgoing message before it reaches a tenant. Leases whose payments aren't in the ledger would get false late notices.

## Rental receipts and owner previews (2026-12-12)

**Decision** — Use one monthly balance calculation for Accounting, the owner digest, rental previews and Stripe rent confirmations. Show the prior and current month. Apply confirmed receipts once to their rental and period. Hold unallocated, conflicting or pending receipts for review. Bank data from the Playhouse, Sharingwood and unassigned buckets is reconciliation evidence. A provider notification alone never settles rent.

**Why** — The old jobs used different rules for partial receipts and overlapping months. Name matches could credit the wrong rental. A payer can rent both lodging and a car.

**Decision** — Keep recurring rent reminders owner-only. The scheduled preview uses 6 PM Central and a unique claim per rental, period and stage. Existing exclusions and separately managed leases remain excluded. The older job handles nonmonthly rental exceptions for staff and retains event and signing workflows.

**Why** — Staff need to inspect reconciled amounts before any renter receives an automated collection email. A missing configuration flag must never switch on delivery.

## Monthly vehicle subscription charges (2026-12-12)

**Decision** — Keep base rent and optional FSD separate. Use monthly billing terms to record the amount agreed for each period and the latest verified Tesla total for future estimates. Account for any tax in that vendor total once. The same terms drive accounting, receipt matching and owner previews. A memo naming the month selects that month's terms even for prepayments.

**Why** — The quoted subscription price can differ from the charge on the renewal. A payment covering both rent and FSD otherwise appears to be excess rent. Historical amounts must stay stable when pricing changes.

**Decision** — Track vehicle rental tax separately. Hold unpaid vehicle reminders for review until the treatment is known. Only an explicitly configured separate rental tax amount increases the total.

**Why** — A Tesla payment confirmation shows a vendor charge. It does not establish the tax treatment of the rental contract.

## Clock-in location guards and 8-hour check-out email (2026-12-18)

**Decision** — No location, no clock-in. The associate time clock asks the browser for a fresh position on every Clock In tap and creates no entry if it is denied, unavailable or times out. There is no skip. The database rejects any live clock-in without a location, so other clients can't get around it. Manual entries (always closed) are unchanged.

**Why** — The owner asked that associates not be able to check in without a location, and that the app keep asking.

**Decision** — "The property" is the surveyed parcel boundary (`parcels` id 1) plus a 50 m buffer, configured only in `public.time_clock_geofence()`. A clock-in outside it is still allowed, flagged on the entry (`location_flag`, distance shown in Staff → Work Tracking), and the associate gets one email. Clock-ins marked Remote/Virtual are flagged `remote`, and spaces at another street address (Sharingwood) are flagged `other_property`. Neither is emailed.

**Why** — The owner asked for an email, not a block. The parcel is the authoritative geometry. `spaces.gps` for the Playhouse is about 5.6 km off. Remote work and the WA property are legitimate, so emailing those associates on every shift would be noise. Admins still see the flag.

**Decision** — If an entry is still open 8 hours after clock-in, the associate gets one email linking to the time clock. It is checked every 15 minutes. There is no daily repeat and no auto clock-out. Manual and hidden entries are skipped.

**Why** — The owner asked for an email only. One email per entry keeps it from becoming nagging spam. The admin view shows "8h reminder sent".

**Decision** (addendum, 2026-12-18) — The clock-in screen asks for location as soon as it opens, before any tap. Clock In stays disabled until location is enabled **and** a fresh position fix (≤ 5 min old, refreshed every 2 min) exists. If permission is hard-denied, a notice that can't be dismissed shows the exact steps to turn location back on for iPhone Safari, Android Chrome or desktop. It says plainly that the browser will not ask again. The screen re-checks on the permission `change` event, when the page regains focus or becomes visible, and on "Check again". The moment location works, Clock In enables without a reload. The tap itself still takes a brand-new fix, and the DB trigger is still the backstop.

**Decision** — Clock-out asks for location the same way but **never blocks**. If no fix arrives within about 13 s (GPS off, denied, or a prompt nobody answers), the entry closes without a clock-out location and the associate is told to turn location on.

**Why** — The owner said "make sure we ask for location and that they enable it". Blocking clock-in enforces that. Blocking clock-out would trap people clocked in and inflate hours, which is worse than one missing clock-out point. The old clock-out path could hang forever on an unanswered permission prompt, because the browser's geolocation timeout doesn't start until permission is granted. It now has its own safety timer.

## Deploys don't depend on Supabase (2026-12-19)

**Decision** — The static-site release no longer waits for Supabase. `bump-version.sh` tries `record_release_event` briefly. If that fails, it computes the version locally from `version.json`, ships, and records the event afterwards in a non-blocking retry, or by manual replay from the `release-event-pending` artifact. See `devcontrol/devdocs/DEPLOY.md` → "Supabase never blocks a deploy".

**Why** — On 2026-12-19 a Supabase Disk IO budget depletion made the RPC time out (57014) on five pushes in a row, and no page could ship, although the site is static and needs nothing from the database to deploy. The release ledger is useful history but not worth an outage. The IO drain itself was `payroll_cron_watchdog()` full-scanning the never-purged `cron.job_run_details` every hour. It is fixed in `supabase/migrations/20261219_io_budget_watchdog_release_event.sql`.

