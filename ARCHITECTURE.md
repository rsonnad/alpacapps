# AlpacApps System Architecture

Comprehensive documentation for the AlpacApps property management system.

## Overview

AlpacApps manages rental spaces at AlpacApps Residency (160 Still Forest Drive, Cedar Creek, TX). The system tracks spaces, tenants, bookings, payments, and photos.

## Components

```
┌──────────────────────────────────────────────────────────────────┐
│                          USERS                                    │
│                            │                                      │
│          ┌─────────────────┼──────────────────┐                   │
│          ▼                 ▼                  ▼                   │
│      Browser           Discord       iOS / Android               │
│          │                 │                  │                   │
└──────────┼─────────────────┼──────────────────┼───────────────────┘
           │                 │                  │
           ▼                 ▼                  ▼
┌────────────────┐  ┌──────────────┐  ┌──────────────────────┐
│ GitHub Pages   │  │  OpenClaw    │  │  Native Mobile Apps  │
│ (Web UI)       │  │  (Discord)   │  │  (iOS + Android)     │
│                │  │              │  │                      │
│ HTML/CSS/JS    │  │  Hostinger   │  │  Swift (iOS)         │
│ No backend     │  │              │  │  Kotlin (Android)    │
└──────┬─────────┘  └──────┬───────┘  └──────────┬───────────┘
       │                   │                     │
       └──────────┬────────┘─────────────────────┘
                  ▼
        ┌─────────────────────────────────┐
        │           SUPABASE              │
        │                                 │
        │  ┌───────────┐ ┌─────────────┐  │
        │  │ PostgreSQL│ │   Storage   │  │
        │  │ Database  │ │ (housephotos)│  │
        │  └───────────┘ └─────────────┘  │
        │                                 │
        │  ┌─────────────────────────┐    │
        │  │    Edge Functions       │    │
        │  │  (72 serverless funcs)  │    │
        │  │  incl. Centralized API  │    │
        │  └─────────────────────────┘    │
        │                                 │
        │  Project: aphrrfprbixmhissnjfn  │
        └─────────────────────────────────┘
```

## Hosting Locations

| Component | Host | URL/Location |
|-----------|------|--------------|
| Admin UI | GitHub Pages | https://alpacaplayhouse.com/ |
| Source Code | GitHub | https://github.com/rsonnad/alpacapps |
| Database | Supabase | https://aphrrfprbixmhissnjfn.supabase.co |
| Photo Storage | Supabase Storage | bucket: `housephotos` |
| Lease Documents | Supabase Storage | bucket: `lease-documents` |
| Bug Screenshots | Supabase Storage | bucket: `bug-screenshots` |
| OpenClaw Chatbot Gateway | Hostinger VPS | https://alpaclaw.cloud (Caddy → Docker:43414) |
| Bug Fixer Worker | Hostinger VPS | systemd service on Hostinger |
| Feature Builder Worker | Hostinger VPS | systemd service on Hostinger |
| E-Signatures | SignWell | API: signwell.com/api |
| Payments | Square | API: connect.squareup.com |
| Email (Outbound) | Resend | Domain: alpacaplayhouse.com, API key in Supabase secrets |
| Email (Inbound) | Resend | Webhook → `resend-inbound-webhook` Edge Function |
| SMS Notifications | Telnyx | Phone: +17377474737, config in `telnyx_config` table |
| Error Monitoring | Custom | Daily digest emails via Resend |
| Bug Reporter | Chrome Extension + Hostinger | Extension: local install, Worker: Hostinger VPS |
| Bug Screenshots | Supabase Storage | bucket: `bug-screenshots` |
| Rental Agreements | Google Drive | Folder ID: 1IdMGhprT0LskK7g6zN9xw1O8ECtrS0eQ (legacy) |
| Home Server (Alpuca) | On-premise Mac mini M4 | LAN: 192.168.1.200, Tailscale: 100.74.59.97 |
| Sonos Control API | Alpuca | node-sonos-http-api on port 5005 |
| Camera Talkback Relay | Alpuca | FFmpeg WebSocket relay on port 8902 |
| Network Management | UDM Pro | UniFi Network API on https://192.168.1.1 |
| Camera Streaming | go2rtc on Alpuca | RTSP→HLS via Caddy proxy at cam.alpacaplayhouse.com |
| Nest Thermostats | Google SDM API | OAuth tokens in `nest_config` table |
| Weather Forecast | OpenWeatherMap | API key in `weather_config` table |
| Govee Lighting | Govee Cloud API | API key as Supabase secret `GOVEE_API_KEY` |
| Tesla Fleet API | Tesla Developer | Fleet API creds in `tesla_accounts` table |
| LG ThinQ | LG ThinQ Connect API | PAT auth in `lg_config` table |
| AI Image Gen | Gemini 2.5 Flash | Worker on Hostinger VPS, Nano Banana MCP locally |
| Voice Calling | Vapi.ai | Config in `vapi_config` table |
| PayPal Payouts | PayPal Payouts API | Config in `paypal_config` table |
| Identity Verification | Claude Vision API | `verify-identity` Edge Function |
| Airbnb Calendar Sync | Airbnb iCal | `airbnb-sync` Edge Function |
| Mobile App (iOS) | App Store (pending) | Native Swift/SwiftUI, app ID: `com.alpacaplayhouse.app` |
| Mobile App (Android) | Play Store (pending) | Native Kotlin/Jetpack Compose, app ID: `com.alpacaplayhouse.app` |
| Brave Web Search | Brave Search API | API key as Supabase secret `BRAVE_API_KEY` |
| Kiosk App (Android) | Cloudflare R2 | Native Kotlin, APK at R2 `downloads/alpaca-kiosk.apk` |
| Stripe Payments | Stripe API | Config in `stripe_config` table |
| Square Webhook | Supabase Edge Function | `square-webhook` (payment/refund status) |
| Stripe Webhook | Supabase Edge Function | `stripe-webhook` (payment/transfer status) |
| PAI Discord Bot | Hostinger VPS | `pai-discord.service` (bridges Discord → alpaca-pai) |
| Anova Oven | Anova Developer API | WebSocket API, config in `anova_config` table |
| Glowforge Laser | Glowforge Cloud API | Undocumented API, config in `glowforge_config` table |
| Payment Page | GitHub Pages | Self-service tenant payment at `/pay/` |
| Hostinger VPS | Hostinger KVM 4 | All workers, OpenClaw gateway, Docker, 15GB RAM, 200GB disk |
| Spirit Whisper Worker | Hostinger VPS | PAI daily whisper scheduler & delivery |
| Live Subtitles | Hostinger VPS | Real-time speech-to-text + translation server |
| Camera Event Poller | Hostinger VPS | UniFi Protect smart detection → SMS alerts |
| Blink Poller | Alpuca | Blink camera snapshot poller → Supabase Storage |
| Home Assistant (HAOS) | Alpuca (QEMU VM) | LAN: 192.168.1.39, 30+ smart devices (WiZ, Govee, Tuya/SmartLife) |

## Repository Structure

```
alpacapps/
├── index.html              # Landing page (redirects to spaces)
├── package.json            # Root package.json (Tailwind CSS build tools)
├── styles/
│   ├── site.css            # Main site styles (CSS custom properties, DM Sans)
│   ├── tailwind.css        # Tailwind v4 source (theme + content sources)
│   └── tailwind.out.css    # Compiled Tailwind CSS (built by CI)
├── app.js                  # Legacy (redirects)
├── 404.html                # GitHub Pages 404 handler
│
├── bug-reporter-extension/ # Chrome extension for bug reports
│   ├── manifest.json       # Manifest V3 config
│   ├── popup.html          # Extension popup UI
│   ├── popup.js            # Screenshot capture & annotation logic
│   ├── popup.css           # Extension styling
│   ├── install.html        # Tester installation guide
│   └── icons/              # Extension icons (16, 48, 128px)
│
├── bug-fixer/              # Bug Scout - autonomous bug fixer (runs on Hostinger VPS)
│   ├── bug_scout.js        # Main polling loop & Claude Code execution
│   ├── package.json        # Dependencies
│   ├── install.sh          # Server setup script
│   └── bug-fixer.service   # systemd unit file
│
├── shared/                 # Shared modules
│   ├── supabase.js         # Supabase client singleton
│   ├── auth.js             # Authentication module
│   ├── admin-shell.js      # Admin page shell (auth, nav, role checks)
│   ├── resident-shell.js   # Resident page shell (auth, tab nav, PAI widget)
│   ├── media-service.js    # Media upload/management service
│   ├── rental-service.js   # Rental application workflow
│   ├── event-service.js    # Event hosting request workflow
│   ├── lease-template-service.js  # Lease template parsing
│   ├── event-template-service.js  # Event agreement template parsing
│   ├── worktrade-template-service.js  # Work trade agreement template parsing
│   ├── pdf-service.js      # PDF generation (jsPDF)
│   ├── signwell-service.js # SignWell e-signature API
│   ├── square-service.js   # Square payment processing (client-side)
│   ├── email-service.js    # Email sending via Resend
│   ├── sms-service.js      # SMS sending via Telnyx
│   ├── hours-service.js    # Associate hours tracking
│   ├── identity-service.js # Identity verification
│   ├── payout-service.js   # PayPal payouts
│   ├── accounting-service.js # Accounting/ledger service
│   ├── stripe-service.js    # Stripe payment processing (config, PaymentIntent, Stripe.js)
│   ├── brand-config.js      # Brand configuration loader (colors, fonts, logos from DB)
│   ├── voice-service.js    # Vapi voice assistant config
│   ├── pai-widget.js       # PAI floating chat widget
│   ├── chat-widget.js      # Chat widget component
│   ├── error-logger.js     # Client-side error capture and reporting
│   ├── site-components.js  # Shared site UI components
│   ├── version-info.js     # Version badge click handler
│   └── timezone.js         # Timezone utilities (Austin/Chicago)
│
├── supabase/               # Supabase Edge Functions (72 functions)
│   └── functions/
│       ├── _shared/           # Shared modules across edge functions
│       │   ├── permissions.ts      # Permission checking helpers
│       │   ├── api-permissions.ts  # API permission matrix & role levels
│       │   ├── api-helpers.ts      # API auth resolution, response builders, query helpers
│       │   ├── r2-upload.ts        # Cloudflare R2 upload/delete helpers
│       │   └── template-engine.ts  # Email template rendering
│       ├── api/               # Centralized Internal REST API (20 resources, role-based RBAC)
│       ├── signwell-webhook/  # E-signature completion webhook
│       ├── event-payment-reminder/  # Daily cron: 10-day payment reminders
│       ├── process-square-payment/  # Square payment processing
│       ├── refund-square-payment/   # Square payment refunds
│       ├── record-payment/    # Smart payment recording with AI matching
│       ├── resolve-payment/   # Manual payment resolution
│       ├── confirm-deposit-payment/ # Deposit payment confirmation
│       ├── error-report/      # Error logging and daily digest emails
│       ├── send-email/        # Email sending via Resend (43+ templates)
│       ├── send-sms/          # Outbound SMS via Telnyx
│       ├── telnyx-webhook/    # Inbound SMS receiver
│       ├── resend-inbound-webhook/  # Inbound email receiver & router + Zelle auto-recording
│       ├── contact-form/      # Contact form submission handler
│       ├── govee-control/     # Govee Cloud API proxy (resident+ auth)
│       ├── sonos-control/     # Sonos HTTP API proxy via Alpuca (resident+ auth)
│       ├── nest-control/      # Google SDM API proxy with OAuth token mgmt (resident+ auth)
│       ├── nest-token-refresh/ # Standalone Nest OAuth token refresher
│       ├── tesla-command/     # Tesla Fleet API commands (lock, unlock, wake, flash, honk)
│       ├── lg-control/        # LG ThinQ laundry control
│       ├── alpaca-pai/        # PAI chat + voice assistant (Gemini-powered)
│       ├── ask-question/      # PAI Q&A backend
│       ├── verify-identity/   # DL photo → Claude Vision → auto-verify
│       ├── paypal-payout/     # PayPal payouts for associates
│       ├── paypal-webhook/    # PayPal payout status webhooks
│       ├── vapi-server/       # Vapi voice assistant server URL handler
│       ├── vapi-webhook/      # Vapi call lifecycle events
│       ├── airbnb-sync/       # Airbnb iCal → blocking assignments
│       ├── ical/              # Export assignments as iCal per space
│       ├── regenerate-ical/   # Regenerate iCal on assignment changes
│       ├── square-webhook/       # Square payment/refund status webhook (ACH tracking)
│       ├── process-stripe-payment/ # Create Stripe PaymentIntent (ACH/card)
│       ├── stripe-webhook/       # Stripe payment/transfer status webhook
│       ├── stripe-connect-onboard/ # Stripe Connect Express account creation
│       ├── stripe-payout/        # Outbound ACH payments via Stripe Connect
│       ├── anova-control/        # Anova Precision Oven WebSocket API proxy
│       ├── glowforge-control/    # Glowforge laser cutter status API
│       └── reprocess-pai-email/  # Reprocess failed PAI email classifications
│
├── login/                  # Login page
│   ├── index.html
│   └── app.js
│
├── spaces/                 # Consumer-facing spaces view
│   ├── index.html
│   ├── app.js              # Public space listing (filtered)
│   │
│   ├── apply/              # Rental application form
│   │   └── index.html      # Multi-section form with Square payment
│   │
│   └── events/             # Event hosting request form
│       └── index.html      # Event form with policies & acknowledgments
│
├── spaces/admin/           # Admin dashboard
│   ├── index.html          # Admin spaces view
│   ├── spaces.html/.js     # Space management
│   ├── manage.html         # Management dashboard (tabs)
│   ├── rentals.html/.js    # Rental application pipeline (Kanban)
│   ├── events.html/.js     # Event hosting request pipeline
│   ├── accounting.html/.js # Accounting/ledger dashboard
│   ├── media.html/.js      # Media library with tagging
│   ├── voice.html/.js      # Voice assistant config + call logs
│   ├── faq.html/.js        # FAQ/AI configuration
│   ├── worktracking.html/.js # Admin hours management
│   ├── sms-messages.html/.js # SMS conversation viewer
│   ├── templates.html/.js  # Lease/event template editor
│   ├── settings.html/.js   # System settings
│   └── users.html/.js      # User management + invitations
│
├── pay/                   # Self-service tenant payment page
│   └── index.html         # Stripe PaymentElement + manual methods (Zelle, Venmo, PayPal)
│
├── residents/             # Resident-facing pages (auth required, resident+ role)
│   ├── climate.html       # Climate page: thermostats + weather forecast
│   ├── thermostat.js      # Climate page logic (Nest API + OpenWeatherMap)
│   ├── lighting.html      # Govee lighting control page
│   ├── lighting.js        # Lighting page logic
│   ├── sonos.html         # Sonos music control page
│   ├── sonos.js           # Music page logic
│   ├── cameras.html       # Camera feeds page + two-way talkback
│   ├── cameras.js         # Camera page logic + CameraTalkback class
│   ├── cars.html          # Vehicle info page + Tesla commands
│   ├── cars.js            # Cars page logic
│   ├── laundry.html       # LG washer/dryer monitoring
│   ├── laundry.js         # Laundry page logic
│   ├── profile.html       # User profile (avatar, bio, social, privacy)
│   ├── profile.js         # Profile page logic
│   ├── sensorinstallation.html  # UP-SENSE sensor installation guide
│   └── residents.css      # Shared CSS for all resident pages
│
├── associates/            # Associate-facing pages (auth required, associate+ role)
│   ├── worktracking.html  # Clock in/out, timesheets, payment prefs
│   └── worktracking.js    # Work tracking logic
│
├── lost.html              # Emergency contacts page (reversed phone numbers)
│
├── scripts/               # Server-side scripts and configs
│   ├── bump-version.sh    # Version bumper (DB + all HTML files)
│   ├── go2rtc/            # go2rtc camera streaming config
│   │   └── go2rtc.yaml    # Stream definitions (3 cameras × 3 qualities)
│   └── talkback-relay/    # Camera two-way audio relay
│       └── talkback-relay.js  # WebSocket → FFmpeg → UDP to camera
│
├── mobile/                # iOS & Android mobile app (Capacitor)
│   ├── capacitor.config.ts  # App config (ID, plugins, platform settings)
│   ├── package.json         # Capacitor dependencies
│   ├── scripts/
│   │   └── copy-web.js      # Build: web assets → www/, inject capacitor.js
│   ├── app/                 # Mobile-first SPA source
│   │   ├── index.html       # App shell (overlays + tabs + bottom nav)
│   │   ├── mobile.css       # Dark theme stylesheet
│   │   ├── mobile-app.js    # Orchestrator (auth, tabs, lazy loading)
│   │   └── tabs/            # Tab modules (lazy-loaded)
│   │       ├── cameras-tab.js
│   │       ├── music-tab.js
│   │       ├── lights-tab.js
│   │       ├── climate-tab.js
│   │       └── cars-tab.js
│   ├── android/             # Android native project (Android Studio)
│   ├── ios/                 # iOS native project (Xcode)
│   └── www/                 # Built output (gitignored)
│
├── shared/services/       # Data service modules (shared between web + mobile)
│   ├── poll-manager.js      # Reusable polling with visibility pause
│   ├── camera-data.js       # Camera stream config from DB
│   ├── sonos-data.js        # Sonos zone state + control
│   ├── lighting-data.js     # Govee device groups + control
│   ├── climate-data.js      # Nest thermostat state + control
│   ├── cars-data.js         # Tesla vehicle data + commands
│   ├── laundry-data.js      # LG washer/dryer state + control
│   ├── oven-data.js          # Anova oven state + control via `anova-control` edge function
│   └── glowforge-data.js     # Glowforge laser cutter status via `glowforge-control` edge function
│
├── feature-builder/       # PAI Feature Builder (runs on Hostinger VPS)
│   ├── feature_builder.js # Poll DB → Claude Code → branch → merge
│   ├── package.json       # Dependencies
│   ├── install.sh         # Server setup script
│   └── feature-builder.service  # systemd unit file
│
├── pai-discord/           # PAI Discord Bot (bridges Discord → alpaca-pai edge function)
│   ├── bot.js             # Discord.js v14 bot (DMs, channels, @mentions)
│   ├── pai-discord.service # systemd unit file
│   └── install.sh         # Server installation script
│
├── bug-reporter-extension/ # Chrome extension for bug reporting
│   ├── manifest.json       # Manifest V3
│   ├── popup.html/js/css   # Extension UI
│   ├── icons/              # Extension icons
│   └── install.html        # Tester installation guide
│
└── bug-fixer/              # Bug Scout - autonomous bug fixer (runs on DO)
    ├── bug_scout.js        # Main: poll → Claude Code → branch → merge → deploy
    ├── package.json        # Dependencies
    ├── install.sh          # Server setup script
    └── bug-fixer.service   # systemd unit file
```

## Database Schema

### Core Tables

**spaces** - Rental units and event spaces
- `id` (uuid, PK)
- `name`, `description`, `location`
- `type` (free-form text: "Dwelling", "Amenity", "Event", etc.)
- `monthly_rate`, `weekly_rate`, `nightly_rate`
- `sq_footage`, `bath_privacy` (private/shared), `bath_fixture`
- `beds_king`, `beds_queen`, `beds_double`, `beds_twin`, `beds_folding`
- `min_residents`, `max_residents`, `gender_restriction`
- `is_listed`, `is_secret`, `can_be_dwelling`, `can_be_event`, `is_archived`
- `parent_id` (self-reference for nested spaces)

**people** - Tenants, staff, guests
- `id` (uuid, PK)
- `first_name`, `last_name` (nullable)
- `type` (tenant, staff, airbnb_guest, house_guest)
- `email`, `phone`, `forwarding_address`

**assignments** - Bookings and leases
- `id` (uuid, PK)
- `person_id` (FK → people)
- `type` (dwelling, event)
- `status` (active, completed, cancelled, pending_contract, contract_sent)
- `start_date`, `end_date`
- `desired_departure_date` (early exit: when tenant wants to leave)
- `desired_departure_listed` (boolean: when true, early exit date affects consumer availability)
- `rate_amount`, `rate_term` (monthly, weekly, nightly, flat)
- `deposit_amount`, `is_free`

**assignment_spaces** - Junction: assignments ↔ spaces
- `assignment_id` (FK), `space_id` (FK)

### Media System (New)

The system has migrated from the legacy `photos` table to a unified `media` system with tagging support.

**media** - All media assets (images, videos, documents)
- `id` (uuid, PK)
- `url` (Supabase storage URL)
- `storage_path` (path in storage bucket)
- `mime_type`, `file_size`
- `width`, `height` (for images)
- `title`, `caption`
- `category` (mktg, projects, archive)
- `uploaded_by`, `created_at`, `updated_at`

**media_spaces** - Junction: media ↔ spaces
- `media_id` (FK), `space_id` (FK)
- `display_order` (integer for ordering)
- `is_primary` (boolean, primary image for space)

**media_tags** - Tag definitions
- `id` (uuid, PK)
- `name` (unique tag name)
- `color` (hex color for display)

**media_tag_assignments** - Junction: media ↔ tags
- `media_id` (FK), `tag_id` (FK)

### Legacy Photo System (Deprecated)

**photos** - Photo metadata (legacy, still used by consumer view)
- `id` (uuid, PK)
- `url` (Supabase storage URL)
- `caption`, `uploaded_by`

**photo_spaces** - Junction: photos ↔ spaces (legacy)
- `photo_id` (FK), `space_id` (FK)

**photo_requests** - Pending photo requests
- `id` (uuid, PK)
- `space_id` (FK)
- `description`, `status` (pending, submitted, approved, rejected)
- `requested_by`, `requested_at`
- `submitted_photo_url`, `submitted_by`, `submitted_at`
- `reviewed_at`, `rejection_reason`
- `fulfilled_by_photo_id` (FK → photos)

### Lease Agreement System

**lease_templates** - Markdown templates with placeholders
- `id` (uuid, PK)
- `name` - Template name
- `content` - Markdown with `{{placeholder}}` syntax
- `version` - Version number (auto-incremented)
- `is_active` - Only one template active at a time
- `created_at`, `updated_at`, `created_by`

**signwell_config** - SignWell API configuration (single row)
- `id` (integer, always 1)
- `api_key` - SignWell API key
- `webhook_secret` - For webhook verification
- `test_mode` - Boolean for test vs production

**rental_applications** - Full application tracking
- `id` (uuid, PK)
- `person_id` (FK → people)
- `application_status` - submitted, approved, denied, delayed, withdrawn
- `agreement_status` - pending, generated, sent, signed
- `deposit_status` - pending, requested, partial, received, confirmed

Application details:
- `desired_space_id`, `desired_move_in`, `desired_term`
- `application_fee_paid`, `application_fee_amount`, `application_fee_code`

Approved terms:
- `approved_space_id`, `approved_rate`, `approved_rate_term`
- `approved_move_in`, `approved_lease_end`
- `notice_period` - none, 1_day, 1_week, 30_days, 60_days
- `security_deposit_amount`
- `reservation_deposit_amount` - Due after lease signing, credited to first month
- `move_in_deposit_amount` - Always equal to one period's rent
- `additional_terms`

Lease documents:
- `generated_pdf_url` - Supabase storage URL of generated lease
- `signwell_document_id` - SignWell document tracking ID
- `signed_pdf_url` - URL of signed lease after e-signature
- `agreement_signed_at` - Timestamp when both parties signed

Deposit tracking:
- `reservation_deposit_paid`, `reservation_deposit_paid_at`, `reservation_deposit_method`
- `move_in_deposit_paid`, `move_in_deposit_paid_at`, `move_in_deposit_method`
- `security_deposit_paid`, `security_deposit_paid_at`, `security_deposit_method`

**event_hosting_requests** - Event booking applications
- `id` (uuid, PK)
- `person_id` (FK → people)
- `request_status` - submitted, under_review, approved, denied, delayed, withdrawn
- `agreement_status` - pending, generated, sent, signed
- `deposit_status` - pending, requested, partial, received, confirmed

Event details:
- `event_name`, `event_description`, `event_type`
- `event_date`, `event_start_time`, `event_end_time`
- `expected_guests`, `is_ticketed`, `ticket_price_range`
- `organization_name`, `has_hosted_before`

Staffing contacts:
- `setup_staff_name`, `setup_staff_phone`
- `cleanup_staff_name`, `cleanup_staff_phone`
- `parking_manager_name`, `parking_manager_phone`

Fees:
- `rental_fee` - Default $295, due 7 days before event
- `reservation_fee` - Default $95, collected at application time via Square, refundable (reservation deposit)
- `cleaning_deposit` - Default $195, due 7 days before event, refundable
- `{fee}_paid`, `{fee}_paid_at`, `{fee}_method` for each
- `payment_reminder_sent_at` - Timestamp when 10-day payment reminder email was sent

Lease documents (same as rental):
- `agreement_document_url`, `signwell_document_id`, `signed_pdf_url`, `agreement_signed_at`

Acknowledgments (boolean flags for each policy):
- `ack_no_address_posting`, `ack_parking_management`, `ack_noise_curfew`
- `ack_no_alcohol_inside`, `ack_no_meat_inside`, `ack_no_rvs`
- `ack_no_animals_inside`, `ack_cleaning_responsibility`
- `ack_linens_furniture`, `ack_propane_reimbursement`

**event_request_spaces** - Junction: event requests ↔ spaces
- `event_request_id` (FK), `space_id` (FK)
- `space_type` - requested, approved, excluded

**payment_methods** - Available payment options
- `id` (uuid, PK)
- `name` - Display name (Venmo, Zelle, PayPal, Bank Transfer)
- `method_type` - venmo, zelle, paypal, bank_ach
- `account_identifier` - @username, email, phone
- `instructions` - Custom instructions for tenants
- `display_order`, `is_active`

### Square Payment System

**square_config** - Square API configuration (single row)
- `id` (integer, always 1)
- `application_id` - Square application ID
- `access_token` - Square API access token
- `location_id` - Square business location ID
- `environment` - 'sandbox' or 'production'
- `is_active` - Whether Square payments are enabled
- `webhook_signature_key` - HMAC key from Square Developer Console

**fee_settings** - Configurable default fees
- `id` (uuid, PK)
- `fee_type` - 'rental_application', 'event_cleaning_deposit', 'event_reservation_deposit'
- `default_amount` - Default fee amount in dollars
- `description` - Admin description
- `is_active` - Whether this fee type is enabled

**fee_codes** - Discount/promo codes that set specific prices
- `id` (uuid, PK)
- `code` - The code string (e.g., "FRIEND50")
- `fee_type` - Which fee this code applies to (FK → fee_settings.fee_type)
- `price` - The actual price when this code is used (0 = free)
- `description` - Internal note for admin
- `usage_limit` - Max uses (null = unlimited)
- `times_used` - Current usage count
- `expires_at` - Expiration timestamp (null = never)
- `is_active` - Whether code can be used

**square_payments** - Record of all Square transactions
- `id` (uuid, PK)
- `payment_type` - 'rental_application', 'event_deposit'
- `reference_type` - 'rental_application', 'event_hosting_request'
- `reference_id` - UUID of the related application/request
- `square_payment_id` - Square's payment ID
- `square_order_id` - Square's order ID
- `amount` - Amount charged
- `fee_code_used` - Code used (if any)
- `original_amount` - Original fee before code
- `status` - 'pending', 'completed', 'failed', 'refunded'
- `receipt_url` - Square receipt URL
- `square_source_type` - CARD, BANK_ACCOUNT
- `square_event_id` - Webhook event ID for dedup
- `completed_at` - When ACH payment completed
- `failed_at` - When ACH payment failed
- `failure_reason` - Reason for failure
- `created_at`

### Stripe Payment System

**stripe_config** - Stripe API credentials + webhook secrets (single row, id=1)
- `publishable_key`, `secret_key`, `sandbox_publishable_key`, `sandbox_secret_key`
- `webhook_secret`, `sandbox_webhook_secret`
- `connect_enabled`, `is_active`, `test_mode`

**stripe_payments** - Inbound payment records linked to PaymentIntents
- `payment_type`, `reference_type`, `reference_id`
- `amount`, `original_amount`, `fee_code_used`
- `status` - pending, completed, failed, refunded
- `stripe_payment_intent_id`, `stripe_charge_id`, `receipt_url`
- `error_message`, `person_id`, `person_name`
- `ledger_id` (FK → ledger), `is_test`

### Anova Precision Oven System

**anova_config** - Anova Developer API configuration (single row, id=1)
- `pat`, `ws_url`, `is_active`, `test_mode`, `last_error`, `last_synced_at`

**anova_ovens** - Anova oven devices with cached state
- `cooker_id` (unique), `name`, `oven_type`, `firmware_version`, `hardware_version`
- `space_id` (FK → spaces), `display_order`, `is_active`
- `last_state` (jsonb), `last_synced_at`, `lan_ip`, `notes`

### Glowforge Laser Cutter System

**glowforge_config** - Glowforge Cloud API configuration (single row, id=1)
- `email`, `session_cookies`, `session_expires_at`
- `is_active`, `test_mode`, `last_error`, `last_synced_at`

**glowforge_machines** - Glowforge machines with cached state
- `machine_id` (unique), `name`, `machine_type`
- `space_id` (FK → spaces), `display_order`, `is_active`
- `last_state` (jsonb), `last_synced_at`, `lan_ip`, `notes`

### FlashForge 3D Printer System

**printer_config** - FlashForge printer proxy configuration (single row, id=1)
- `proxy_url`, `proxy_secret`, `is_active`, `test_mode`
- `last_error`, `last_synced_at`

**printer_devices** - 3D printer devices with cached state
- `serial_number` (unique), `name`, `machine_type`, `firmware_version`
- `lan_ip`, `camera_port` (default 8080), `tcp_port` (default 8899)
- `space_id` (FK → spaces), `display_order`, `is_active`
- `last_state` (jsonb), `last_synced_at`, `notes`

### Telnyx SMS System

**telnyx_config** - Telnyx API configuration (single row)
- `id` (integer, always 1)
- `api_key` - Telnyx API Key v2 (Bearer token for `Authorization: Bearer <key>`)
- `messaging_profile_id` - Telnyx Messaging Profile ID (numbers must be assigned to a profile)
- `phone_number` - Telnyx phone number in E.164 format (+17377474737)
- `public_key` - Ed25519 public key for webhook signature verification (Base64-encoded)
- `is_active` - Whether SMS sending is enabled
- `test_mode` - When true, messages are logged but not sent via Telnyx

**sms_messages** - Log of all SMS messages sent and received
- `id` (uuid, PK)
- `person_id` (FK → people, nullable) - Linked tenant/person
- `direction` - 'outbound' or 'inbound'
- `from_number`, `to_number` - E.164 phone numbers
- `body` - Message text content
- `sms_type` - Template type: payment_reminder, deposit_requested, general, bulk_announcement, inbound, etc.
- `telnyx_id` - Telnyx Message ID for tracking
- `status` - queued, sent, delivered, failed, received, test
- `error_code`, `error_message` - For failed messages
- `num_media` - Number of media attachments (inbound MMS)
- `media_urls` (jsonb) - Array of media URLs (inbound MMS)
- `created_at`, `updated_at`

### Supporting Tables

**amenities** - Available amenities (A/C, HiFi Sound, etc.)
- `id` (uuid, PK), `name`, `description`

**space_amenities** - Junction: spaces ↔ amenities
- `space_id` (FK), `amenity_id` (FK)

**payments** - Rent payments
- `id` (uuid, PK)
- `assignment_id` (FK)
- `amount`, `payment_date`, `payment_method`
- `period_start`, `period_end`, `notes`

### Payment Processing System (AI-Assisted)

**payment_sender_mappings** - Cached sender name → tenant mappings (for auto-matching)
- `id` (uuid, PK)
- `sender_name` - Original name (e.g., "KYMBERLY DELIOU")
- `sender_name_normalized` - Lowercase, trimmed (unique)
- `person_id` (FK → people)
- `confidence_score` - 0.00-1.00, from AI matching
- `match_source` - 'gemini', 'manual', 'exact'
- `created_at`, `updated_at`

**payment_processing_log** - Audit trail for all payment processing
- `id` (uuid, PK)
- `raw_payment_string` - Original bank transaction text
- `sender_name`, `parsed_amount`, `parsed_date`, `parsed_method`
- `matched_person_id` (FK), `matched_assignment_id` (FK)
- `match_method` - 'cached', 'gemini', 'exact', 'failed'
- `gemini_response` (JSONB) - Full AI response for debugging
- `payment_id` (FK → payments) - If payment was created
- `status` - 'success', 'pending_review', 'failed'
- `error_message`, `created_at`

**pending_payments** - Queue for payments needing manual review
- `id` (uuid, PK)
- `raw_payment_string`, `sender_name`
- `parsed_amount`, `parsed_date`, `parsed_method`
- `gemini_suggestions` (JSONB) - Array of {person_id, confidence, reasoning}
- `processing_log_id` (FK)
- `resolved_at`, `resolved_by`, `resolution` ('matched', 'ignored')
- `created_at`

### User & Auth System

**app_users** - Application users with roles and profiles
- `id` (uuid, PK)
- `supabase_auth_id` - Supabase Auth user ID
- `email`, `display_name`, `first_name`, `last_name`
- `role` - admin, staff, resident, associate
- `phone`, `phone2`, `avatar_url`, `bio`
- `person_id` (FK → people)
- `nationality`, `location_base`, `gender`
- `privacy_phone`, `privacy_email`, `privacy_bio` - public/residents/private
- `facebook_url`, `instagram_url`, `linkedin_url`, `x_url`
- `created_at`, `last_sign_in_at`

**user_invitations** - Pending invitations
- `email`, `role`, `invited_by`, `expires_at`, `accepted_at`

### Associate Hours & Payouts

**associate_profiles** - Associate metadata
- `app_user_id` (FK → app_users), `person_id` (FK → people)
- `hourly_rate`, `payment_method`, `payment_handle`
- `identity_verification_status` - pending, link_sent, verified, flagged, rejected
- `setup_completed_at`

**time_entries** - Clock in/out records
- `associate_id` (FK → associate_profiles), `space_id` (FK → spaces)
- `clock_in`, `clock_out`, `duration_minutes`
- `is_manual`, `manual_reason`, `notes`
- `latitude`, `longitude`
- `status` - active, completed, paid
- `paid_at`, `payout_id` (FK → payouts)

**work_photos** - Before/during/after work photos
- `time_entry_id` (FK), `associate_id`
- `photo_url`, `photo_type` (before/progress/after), `caption`

**paypal_config** - PayPal API credentials (single row, id=1)
- `client_id`, `client_secret`, `sandbox_client_id`, `sandbox_client_secret`
- `webhook_id`, `sandbox_webhook_id`, `is_active`, `test_mode`

**payouts** - Payout records
- `associate_id`, `person_id`, `amount`, `payment_method`
- `external_payout_id`, `status`, `time_entry_ids` (uuid[]), `ledger_id`, `stripe_instant_payout_id`

**payout_time_entries** - Which payout owns which entry. `UNIQUE(time_entry_id)` is the double-pay guard.

#### Payroll flow and invariants

Paths that move money, all server-side:
- `pay-pending-associates`: automatic payouts. It runs nightly at 02:30 UTC. It also runs at 8 PM Central for `instant_payout` associates, then tries a Stripe Instant Payout.
- `stripe-payout` / `paypal-payout`: staff UI clicks, plus weekly-summary approvals via `approve-email`.

Invariants every path follows. Do not break them:
1. **One amount calculator.** `supabase/functions/_shared/payout-breakdown.ts` computes each entry's hours × its own `hourly_rate` (profile rate if missing), plus `daily_extra` × distinct Central work days. The staff UI (`staff/payments.js`, `hoursService.markPaid`) mirrors it for display.
2. **Claim before money moves.** Steps in order (`_shared/payout-claims.ts`):
   - insert `payouts` with status `pending`
   - insert `payout_time_entries`
   - call the provider
   - write `ledger`
   - set `time_entries.payment_status = 'paid'`
   - **If the provider says no (4xx):** release the claim.
   - **If the outcome is unknown (network error or 5xx):** keep the claim and mark the payout `failed`. An admin must check the provider before deleting the claim.
3. **`payment_status` is the source of truth.** The `time_entries_payment_status_sync` trigger overwrites `is_paid`, so never write `is_paid` alone.
4. **The server writes the ledger for provider payouts.** The client calls `hoursService.markPaid` only for payments made outside the app (cash, Zelle and similar).
5. **Auth.** `pay-pending-associates` accepts the service-role key or an admin/oracle JWT, never the anon key. pg_cron gets the key from `public.payroll_cron_bearer()`, which reads Vault secret `service_role_key`. All payroll cron jobs are defined in `supabase/migrations/20260929_payroll_hardening.sql`.
6. **Watchdog.** `payroll-overdue-check` flags any unpaid, clocked-out hours older than 7 days, whatever the cause.

### Identity Verification

**upload_tokens** - Secure tokenized upload links
- `token`, `person_id` (FK), `app_user_id` (FK)
- `purpose`, `expires_at`, `used_at`

**identity_verifications** - Extracted DL data from Claude Vision
- `person_id`, `app_user_id`, `photo_url`
- `extracted_name`, `extracted_dob`, `extracted_dl_number`, `extracted_address`
- `match_status` - auto_approved, flagged, rejected

### Vapi Voice Calling

**vapi_config** - Vapi API configuration (single row, id=1)
- `api_key`, `phone_number_id`, `is_active`, `test_mode`

**voice_assistants** - Configurable AI voice assistants
- `name`, `system_prompt`, `model`, `voice`, `temperature`
- `tools` (jsonb), `is_active`

**voice_calls** - Call log
- `vapi_call_id`, `caller_phone`, `person_id` (FK)
- `duration_seconds`, `cost_usd`, `transcript` (jsonb)
- `recording_url`, `status`

### Vehicle System

**tesla_accounts** - Tesla account credentials + Fleet API config
- `owner_name`, `tesla_email`, `refresh_token`, `access_token`
- `fleet_client_id`, `fleet_client_secret`, `fleet_api_base`

**vehicles** - All vehicles
- `account_id` (FK → tesla_accounts), `vehicle_api_id`, `vin`
- `name`, `make`, `model`, `year`, `color`, `owner_name`
- `vehicle_state`, `last_state` (jsonb), `last_synced_at`

**vehicle_drivers** - Junction: vehicles ↔ people
- `vehicle_id` (FK), `person_id` (FK)

### Camera & Sensor Systems

**camera_streams** - go2rtc HLS stream configuration
- `camera_name`, `quality`, `stream_name`, `proxy_base_url`, `location`

### LG Laundry System

**lg_config** - LG ThinQ API configuration (single row, id=1)
- `pat`, `api_base`, `country_code`, `client_id`, `is_active`, `test_mode`

**lg_appliances** - LG washer/dryer devices with cached state
- `lg_device_id`, `device_type`, `name`, `model`, `last_state` (jsonb)

**push_tokens** - FCM push notification tokens per user
- `app_user_id` (FK), `token`, `platform`, `device_info`

**laundry_watchers** - Cycle-end notification subscriptions
- `app_user_id` (FK), `appliance_id` (FK)

### Nest & Weather

**nest_config** - Google SDM API OAuth credentials (single row, id=1)
**nest_devices** - Cached thermostat info (3 devices)
**thermostat_rules** - Future rules engine (schema only)
**weather_config** - OpenWeatherMap API configuration (single row, id=1)

### Govee Lighting

**govee_config** - Govee Cloud API configuration (single row, id=1)
**govee_devices** - All Govee/AiDot smart lights (63 devices)
**govee_models** - SKU → friendly model name lookup

### Unified Lighting + Alexa Voice Mapping

**home_assistant_config** - Home Assistant gateway config (singleton row)
- `is_active`, `test_mode`, `use_fallbacks`, `last_synced_at`, `last_error`

**lighting_groups** - Logical room light groups (HA primary + fallbacks)
- `key`, `name`, `area`, `display_order`, `space_id`, `is_active`
- Includes groups like `master_pasture`, `master_bathroom`, `kitchen`, `living_room`

**lighting_group_targets** - Per-group backend targets
- `group_id`, `backend` (`home_assistant`, `wiz_proxy`, `govee_cloud`), `target_id`, `metadata`, `is_active`
- Supports migration mode where HA is primary and WiZ/Govee are fallback adapters

**home_assistant_entities** - HA entity cache from `sync_entities`
- `entity_id`, `domain`, `friendly_name`, `area_name`, `capabilities`, `last_seen_at`

**home_assistant_entity_space_map** - Optional HA entity -> space links
- `entity_id`, `space_id`, `is_primary`, `source`, `confidence`, `is_active`

**alexa_room_targets** - Alexa room-level fallback control targets
- `room_key`, `room_name`, `wiz_ips`, `govee_group_ids`, `is_active`

**alexa_device_room_map** - Alexa device context routing
- `alexa_device_id`, `room_key`, `is_active`, `notes`
- Used so room-less intents (for example "turn lights off") can resolve by Echo location

### AI Image Generation

**image_gen_jobs** - Async image generation job queue
- `prompt`, `job_type`, `status`, `metadata` (jsonb)
- `result_media_id` (FK → media), `result_url`
- `input_tokens`, `output_tokens`, `estimated_cost_usd`
- `batch_id`, `batch_label`, `attempt_count`, `max_attempts`

## Authentication & Security

### API Keys

**Supabase Anon Key** (safe to expose in frontend):
```
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFwaHJyZnByYml4bWhpc3NuamZuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Njk5MzA0MjUsImV4cCI6MjA4NTUwNjQyNX0.yYkdQIq97GQgxK7yT2OQEPi5Tt-a7gM45aF8xjSD6wk
```

This key is embedded in `app.js` and `SKILL.md`. It's protected by Row Level Security (RLS).

### Row Level Security Policies

All tables have RLS enabled with public read access:
```sql
create policy "Public read access" on {table} for select using (true);
```

Storage bucket `housephotos` has public read/write:
```sql
create policy "Allow public uploads" on storage.objects for insert with check (bucket_id = 'housephotos');
create policy "Allow public reads" on storage.objects for select using (bucket_id = 'housephotos');
create policy "Allow public deletes" on storage.objects for delete using (bucket_id = 'housephotos');
```

### Media Upload Pipeline

Images are processed client-side before upload via `shared/media-service.js`:
1. **Validation**: Check file type and size limits
2. **Compression**: Images > 500KB are compressed (max 1920x1920, 85% quality)
3. **Upload**: Stored in Supabase Storage with path `{category}/{timestamp}-{randomId}.{ext}`
4. **Metadata**: Dimensions extracted and stored in `media` table
5. **Linking**: Associated with spaces via `media_spaces` junction table

### Access Control (Application Level)

The UI has two modes controlled by JavaScript:
- **Consumer mode**: Shows only `is_listed = true AND is_secret = false` spaces
- **Admin mode**: Shows all spaces, occupancy details, upload features

This is UI-level only, not enforced at database level. For true security, implement Supabase Auth.

## Current Spaces

| Space | Location | Rate | Status |
|-------|----------|------|--------|
| Skyloft | The House | $1,600/mo | Occupied until Mar 3 |
| Master Pasture Suite | The House | $1,395/mo | Occupied |
| Pequneo Largo Suite | The House | $1,095/mo | Occupied |
| Fuego Trailer | Front Yard | $875/mo | Occupied |
| Big Room (Spartan) | Front Yard | $695/mo | Available |
| Little Room (Spartan) | Front Yard | $595/mo | Occupied |
| Magic Bus | Front Yard | $600/mo | Occupied until Mar 4 |
| Cabin East | Back Pasture | $500/mo | Available |
| Cabin West | Back Pasture | $500/mo | Available |
| Odyssey Static Van | Front Yard | $350/mo | Available |
| Skyloft Beds 1-5 | The House | $300/mo each | Part of Skyloft |

## Key Workflows

### Consumer Views Available Space
1. Browser loads GitHub Pages
2. JS fetches spaces from Supabase
3. Filters to `is_listed=true, is_secret=false`
4. Shows availability based on assignment end dates

### Admin Uploads Media
1. Navigate to admin view or Media Library
2. Click "Add images" or upload button
3. Select file(s), add caption/tags
4. Client compresses image if > 500KB
5. Uploads to Supabase Storage (`housephotos` bucket)
6. Creates record in `media` table with dimensions
7. Links to space via `media_spaces` junction
8. Supports drag-and-drop reordering of photos

### OpenClaw Answers "Who lives in Skyloft?"
1. Discord user asks question
2. OpenClaw uses SKILL.md / API.md for API reference
3. Calls: `POST /functions/v1/api` with `{ resource: "assignments", action: "list", filters: { active: true } }`
4. API returns assignments with person and space joins
5. Returns tenant info

### PAI Creates a Task via API
1. User tells PAI: "Add fix door handle to the project list, assign to Jon for the outhouse"
2. PAI calls `manage_data` tool → routes to `POST /functions/v1/api`
3. API fuzzy-matches "Jon" → app_user, "outhouse" → space
4. Creates task with resolved `assigned_to` and `space_id`
5. PAI confirms: "Created task 'fix door handle' assigned to Jon in Outhouse"

### New Booking Created
1. Add person to `people` table
2. Create assignment with dates, rate
3. Link via `assignment_spaces`
4. UI automatically shows updated availability

## Deployment

### CSS Build System (Tailwind v4)

Tailwind CSS v4 is available for utility-class styling alongside the existing CSS custom properties.

**Source file:** `styles/tailwind.css` — defines theme tokens (AAP color palette, fonts, shadows, radii) and content sources.
**Output file:** `styles/tailwind.out.css` — compiled + minified, committed to repo (no server-side build).
**CI:** GitHub Actions builds Tailwind before the version bump on every push to main.

```bash
# Local development (watch mode)
npm run css:watch

# One-time build
npm run css:build
```

All 54 pages that load `styles/site.css` also load `styles/tailwind.out.css`. The two coexist — use Tailwind utilities for new code, existing CSS for established patterns.

**Tailwind utility examples mapped to AAP tokens:**
- `bg-aap-cream` → `#faf9f6`
- `text-aap-amber` → `#d4883a`
- `border-aap-border` → `#e6e2d9`
- `shadow-aap` → warm subtle shadow
- `rounded-aap` → 8px border radius

### Making UI Changes
```bash
cd ~/Downloads/genalpaca-admin
# edit files
npm run css:build        # rebuild Tailwind if you used new utility classes
git add .
git commit -m "Description"
git push
# Wait 1-2 min, hard refresh browser
# CI will also rebuild Tailwind CSS as part of the version bump
```

### Database Changes
1. Go to Supabase Dashboard → SQL Editor
2. Run migrations
3. UI reflects changes immediately (no redeploy needed)

### Adding New Spaces
```sql
insert into spaces (name, monthly_rate, can_be_dwelling, is_listed, ...)
values ('New Space', 500, true, true, ...);
```

## External Integrations

### SignWell (E-Signatures)
- API: `https://www.signwell.com/api/v1`
- Account: wingsiebird@gmail.com
- API key stored in `signwell_config` table
- Webhook: Supabase Edge Function at `/functions/v1/signwell-webhook`

**Lease Generation Workflow:**
1. Admin opens rental application → Documents tab
2. Click "Preview Agreement" to see populated template
3. Click "Generate PDF" → jsPDF creates PDF → uploads to `lease-documents` bucket
4. Click "Send for Signature" → SignWell API creates document, emails tenant
5. Tenant signs in SignWell
6. SignWell webhook → downloads signed PDF → stores in Supabase → updates status

**Lease Template Placeholders:**
- Tenant: `{{tenant_name}}`, `{{tenant_email}}`, `{{tenant_phone}}`
- Dates: `{{signing_date}}`, `{{lease_start_date}}`, `{{lease_end_date}}`
- Space: `{{dwelling_description}}`, `{{dwelling_location}}`
- Rates: `{{rate}}`, `{{rate_term}}`, `{{rate_display}}`
- Deposits: `{{security_deposit}}`, `{{move_in_deposit}}`, `{{reservation_deposit}}`
- Credits: `{{application_fee_paid}}`, `{{application_fee_credit}}`
- Credits: `{{reservation_deposit_credit}}`, `{{total_credits}}`, `{{first_month_due}}`
- Terms: `{{notice_period}}`, `{{notice_period_display}}`, `{{additional_terms}}`

**Credit Calculation:**
When generating lease agreements, the system calculates credits toward first month's rent:
- Application fee (if paid) is credited
- Reservation deposit (paid after signing) is credited
- `{{first_month_due}}` = Monthly rate - Application fee - Reservation deposit

### Square (Payment Processing)
- API: `https://connect.squareup.com/v2` (production) or `https://connect.squareupsandbox.com/v2` (sandbox)
- Configuration stored in `square_config` table (not hardcoded)
- Client-side: Uses Square Web Payments SDK for card tokenization
- Server-side: Edge Function `process-square-payment` creates actual charges

**Payment Flows:**

1. **Rental Application Fee** (`/spaces/apply/`):
   - Default fee set in `fee_settings` table (e.g., $35)
   - Applicant can enter discount code to reduce or waive fee
   - Fee codes set actual prices (code with $0 = free)
   - Square card form appears if fee > $0
   - Payment processed during form submission
   - Fee credited toward first month's rent (shown in lease agreement)

2. **Event Deposits** (`/spaces/hostevent/`):
   - Two deposit types: Cleaning Deposit + Reservation Deposit
   - Each has separate default amounts and codes
   - Combined total shown to user
   - Single Square payment for both deposits
   - Reservation deposit credited toward rental fee (shown in agreement)

**Fee Code System:**
- Codes are NOT discounts but actual price setters
- Code with price $0 = completely waives the fee
- Code with price $20 = charges $20 regardless of default
- Admin configures codes in Settings → Fee Codes
- Codes can have usage limits and expiration dates

**Client-Side Flow:**
1. `square-service.js` loads Square Web Payments SDK
2. Creates card payment form element
3. On submit, tokenizes card (never sends raw card data)
4. Sends token to `process-square-payment` Edge Function
5. Edge Function creates payment via Square API
6. Returns payment ID, receipt URL on success

**Server-Side Edge Function:**
```typescript
// process-square-payment/index.ts
// - Reads Square config from database
// - Validates payment request
// - Creates payment via Square Payments API
// - Records transaction in square_payments table
```

**Square Webhook (ACH Payment Tracking):**
The `square-webhook` edge function receives `payment.created`, `payment.updated`, `refund.created`, and `refund.updated` events from Square. This is critical for ACH bank transfer payments which go PENDING and take 1-3 business days to settle.

- Signature verification: HMAC-SHA256 (`x-square-hmacsha256-signature` header)
- Deduplication via `square_event_id` column
- Updates `square_payments` and `ledger` tables on COMPLETED/FAILED
- Sends admin notification emails on ACH status changes
- Deploy: `supabase functions deploy square-webhook --no-verify-jwt`
- Webhook URL: `https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/square-webhook`
- Setup: Square Developer Console → Webhooks → subscribe to payment.* and refund.* events

### Stripe (Inbound Payments + Associate Payouts)
- API: Stripe PaymentIntents (inbound ACH/card) + Stripe Connect Transfers (outbound payouts)
- Auth: Secret key for server-side, publishable key for client-side Stripe.js
- Config: `stripe_config` table (publishable/secret keys for sandbox + production, webhook secrets, test_mode)
- DB: `stripe_payments` (PaymentIntent tracking), `payment_methods` (display methods on pay page)

**Payment Page** (`/pay/index.html`):
Self-service payment page for tenants with URL params for pre-filling (amount, description, person_id, etc.).
Shows Zelle/Venmo/PayPal (free, manual) + Stripe ACH/card (online, 0.8% fee capped at $5).
Stripe PaymentElement mounts with PaymentIntent clientSecret from `process-stripe-payment` edge function.

**Edge Functions:**
- `process-stripe-payment` — Creates PaymentIntent, returns clientSecret for Stripe.js
- `stripe-webhook` — HMAC-SHA256 verified; handles `payment_intent.succeeded/failed`, `transfer.paid/failed/reversed`, `account.updated`
- `stripe-connect-onboard` — Creates Stripe Connect Express accounts for associate payouts
- `stripe-payout` — Outbound ACH transfers to associates via Stripe Connect

**Confirmation Email:**
Rich receipt with payment history, outstanding balance calculation, and "Pay Now" link for remaining balance.

**Pricing:** ACH: 0.8% capped at $5; Cards: 2.9% + $0.30; Connect transfers: $0.25/payout

### Google Drive (Legacy)
- Rental agreements previously stored in Drive
- Folder: `1IdMGhprT0LskK7g6zN9xw1O8ECtrS0eQ`
- Now superseded by Supabase storage + SignWell

### Centralized Internal REST API
- Single edge function at `POST /functions/v1/api`
- Replaces ad-hoc Supabase queries with a permissioned gateway
- 20 resources: spaces, people, assignments, tasks, users, profile, vehicles, media, payments, bug_reports, time_entries, events, documents, sms, faq, invitations, password_vault, feature_requests, pai_config, tesla_accounts
- Role-based access: 0=public, 1=resident, 2=staff, 3=admin, 4=oracle
- Smart behaviors: fuzzy name/space resolution, auto-timestamps, row-level scoping
- Auth: Bearer JWT, service role key, or future X-API-Key
- Full reference: `API.md`

### OpenClaw (Discord Bot)
- Separate system on the Hostinger VPS (alpaclaw.cloud)
- Uses SKILL.md and API.md for API knowledge
- Can query/update via centralized API or Supabase directly
- Sends bank transaction text to `record-payment` Edge Function for AI-matched payment recording

### Google Gemini (AI Matching)
- Used by `record-payment` Edge Function
- Matches payment sender names to tenants using fuzzy matching
- Considers name variations, typos, and payment amounts
- API key stored as Supabase secret: `GEMINI_API_KEY`
- Model: `gemini-1.5-flash` (low temperature for consistency)

### Brave Search (Web Search for PAI)
- **API**: Brave Search API v1 (`https://api.search.brave.com/res/v1/web/search`)
- **Auth**: `X-Subscription-Token` header with API key (Supabase secret: `BRAVE_API_KEY`)
- **Used by**: `alpaca-pai` edge function as a `search_web` tool
- **Purpose**: Gives PAI real-time web search for current events, local businesses, prices, and anything outside the property knowledge base
- **Advantages over Gemini's built-in `google_search`**: Full control over query, result count, and response parsing; privacy-focused; cost-transparent
- **Rate limit**: 1 QPS, 2,000 queries/month (free tier)
- **Cost**: Free tier: 2,000/mo; Base: $5/mo for 20,000 queries
- **Cost tracking**: `api_usage_log` with vendor `brave`, category `pai_web_search`

### Anova Precision Oven
- API: Anova Developer API via WebSocket (`wss://devices.anovaculinary.io`)
- Auth: Personal Access Token (PAT) from Anova app
- Architecture: Per-request WebSocket in `anova-control` edge function (no polling worker)
- Commands: `CMD_APO_START`, `CMD_APO_STOP`, `CMD_APO_SET_TEMPERATURE_UNIT`
- State data: temp (dry/wet bulbs), probe, timer, door, fan speed, steam/humidity, heating elements, water tank
- DB: `anova_config` (PAT, ws_url), `anova_ovens` (cached state in `last_state` JSONB)
- Cost: $0 (free API)

### Glowforge Laser Cutter
- API: Undocumented Glowforge Cloud API (community reverse-engineered)
- Auth: Cookie-based session auth (CSRF token + login → session cookies)
- Architecture: Per-request in `glowforge-control` edge function (read-only status)
- Credentials: Stored as Supabase secrets (`GLOWFORGE_EMAIL`, `GLOWFORGE_PASSWORD`)
- Session caching: Cookies cached in `glowforge_config.session_cookies` with 7-day expiry
- DB: `glowforge_config` (session/config), `glowforge_machines` (cached state in `last_state` JSONB)
- Cost: $0 (undocumented API)

### FlashForge 3D Printer
- API: FlashForge TCP G-code protocol on port 8899 (no authentication required)
- HTTP REST API on port 8898 (requires checkCode — not used)
- MJPEG camera stream on port 8080
- Architecture: Browser → `printer-control` edge function → Hostinger Caddy → Alpuca (Tailscale) → `printer-proxy.js` (port 8913) → TCP to printer LAN IP
- Proxy: `scripts/printer-proxy/printer-proxy.js` — HTTP→TCP bridge on Alpuca, auto-wraps control commands in M601 S1/M602 (request/release control)
- Edge function: `printer-control` — getStatus, startPrint, pausePrint, resumePrint, cancelPrint, setTemperature, toggleLight, homeAxes, listFiles
- Data service: `shared/services/printer-data.js` — display helpers, temp formatting, print progress
- DB: `printer_config` (proxy URL/secret), `printer_devices` (cached state in `last_state` JSONB)
- Permissions: `view_printer` (all residents), `control_printer` (all residents), `admin_printer_settings` (admin/oracle)
- Device: FlashForge Adventurer 5M Pro "Alpaca Foundry", SN SNMSQE9C09604, FW v3.2.7, 220×220×220mm build volume
- Network: LAN IP 192.168.1.106
- UI: `residents/appliances.js` — "3D Printing" section with status, temps, print progress, camera feed, controls
- Cost: $0 (direct TCP, no cloud API)
- Cost tracking: `api_usage_log` with vendor `flashforge`, categories `printer_status_poll`, `printer_control`

### PAI Discord Bot
- Architecture: Lightweight Node.js bot (`pai-discord/bot.js`) using discord.js v14
- Bridges Discord messages → `alpaca-pai` edge function (same as web chat, email, voice)
- Service: `pai-discord.service` (systemd, bugfixer user) on Hostinger VPS
- Auth: Service role key with `context.source: "discord"`, user lookup via `app_users.discord_id`
- Features: Per-user conversation history (12 msgs, 30 min TTL), typing indicators, message splitting (2000 char limit)
- Listens to: configured channel IDs + DMs + @mentions
- Discord guild: Alpacord (ID: `1471023710755487867`)

### Media Library
- Centralized media management at `/spaces/admin/manage.html`
- Supports tagging, filtering, and bulk operations
- Images stored in Supabase Storage with automatic compression

### Resend (Email Sending & Receiving)
- **Account**: wingsiebird@gmail.com
- **Domain**: `alpacaplayhouse.com` (verified for both sending and receiving)
- **Region**: North Virginia (us-east-1)
- **API**: `https://api.resend.com`
- **API Key**: Stored as Supabase secret `RESEND_API_KEY`
- **Webhook Secret**: Stored as Supabase secret `RESEND_WEBHOOK_SECRET` (SVIX-based signing)

**DNS Records** (managed in GoDaddy):
| Type | Host | Value | Purpose |
|------|------|-------|---------|
| MX | @ | `inbound-smtp.us-east-1.amazonaws.com` (priority 10) | Inbound email receiving |
| MX | send | `feedback-smtp.us-east-1.amazonses.com` (priority 10) | SPF for outbound sending |
| TXT | send | `v=spf1 include:...amazonses.com ~all` | SPF record |
| TXT | resend._domainkey | `p=MIGfMA0GCSqG...` | DKIM signing |

**Outbound Email:**
- Edge Function: `send-email` (43 email templates)
- Client service: `shared/email-service.js`
- From addresses: `noreply@alpacaplayhouse.com` (system), `notifications@alpacaplayhouse.com` (forwards)
- Reply-to: `hello@alpacaplayhouse.com` or original sender for forwards
- Used for: Rental notifications, payment reminders, invitations, bug reports, contact forms, error digests

**Inbound Email:**
- Edge Function: `resend-inbound-webhook` (deployed with `--no-verify-jwt`)
- Webhook URL: `https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/resend-inbound-webhook`
- Webhook event: `email.received`
- Signature verification: SVIX HMAC-SHA256 (headers: `svix-id`, `svix-timestamp`, `svix-signature`)
- Email body NOT included in webhook payload — fetched via `GET /emails/{id}` API call

**Inbound Email Routing Rules** (`*@alpacaplayhouse.com`):
All inbound emails are logged to the `inbound_emails` table, then routed by prefix:

| Prefix | Action | Destination |
|--------|--------|-------------|
| `haydn@` | Forward | `hrsonnad@gmail.com` |
| `rahulio@` | Forward | `rahulioson@gmail.com` |
| `sonia@` | Forward | `sonia245g@gmail.com` |
| `team@` | Forward | `alpacaplayhouse@gmail.com` |
| `herd@` | Special logic | Stub for future AI processing |
| `auto@` | Special logic | Bug report replies create follow-up `bug_reports` row; other replies forwarded to admin |
| (default) | Forward | `alpacaplayhouse@gmail.com` |

**Inbound Email Flow:**
1. External sender emails `someone@alpacaplayhouse.com`
2. MX record routes to Resend (via `inbound-smtp.us-east-1.amazonaws.com`)
3. Resend fires `email.received` webhook to Edge Function
4. Edge Function verifies SVIX signature
5. Fetches full email body from Resend API (`GET /emails/{email_id}`)
6. Logs to `inbound_emails` table
7. Routes based on prefix: forward via Resend send API, or run special logic
8. Forwarded emails use original sender name, set reply-to to original sender

**Inbound Email Database Table: `inbound_emails`**
- `id` (uuid, PK)
- `created_at` (timestamptz)
- `resend_email_id` (text) - Resend's email ID
- `from_address` (text) - Original sender
- `to_address` (text) - Recipient address at alpacaplayhouse.com
- `cc` (text[]) - CC addresses
- `subject` (text)
- `body_html` (text) - Full HTML body
- `body_text` (text) - Plain text body
- `attachments` (jsonb) - Attachment metadata
- `route_action` (text) - "forward" or "special"
- `forwarded_to` (text) - Destination email for forwards
- `forwarded_at` (timestamptz) - When forwarded
- `special_logic_type` (text) - "herd", "auto", etc.
- `processed_at` (timestamptz) - When special logic completed
- `raw_payload` (jsonb) - Full webhook data

### Telnyx (SMS Notifications)
- **Portal**: https://portal.telnyx.com (account: wingsiebird@gmail.com)
- **API Base**: `https://api.telnyx.com/v2/messages`
- **Auth**: Bearer token — `Authorization: Bearer <api_key>` (NOT Basic auth like Twilio)
- **Phone Number**: +17377474737
- **Messaging Profile ID**: `40019c2b-034b-4d3f-9eae-e00a13122927`
- **API Key**: Stored in `telnyx_config.api_key` (generated in Telnyx Portal > API Keys)
- **Public Key**: Stored in `telnyx_config.public_key` (from Telnyx Portal > API Keys > Public Key)
- **Webhook URL**: `https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/telnyx-webhook`

**10DLC Requirement (IMPORTANT):**
US long code numbers require 10DLC registration to send/receive SMS. Without it, messages won't deliver and webhooks won't fire. Register in Telnyx Portal > Messaging > Compliance:
1. Create a **Brand** (Sole Proprietor is simplest)
2. Create a **Campaign** (use case: property management notifications)
3. Assign phone number +17377474737 to the campaign
4. Wait for approval before testing

**Telnyx API Reference:**

Outbound request format:
```
POST https://api.telnyx.com/v2/messages
Headers: Authorization: Bearer <api_key>, Content-Type: application/json
Body: { "from": "+17377474737", "to": "+1XXXXXXXXXX", "text": "message", "type": "SMS", "messaging_profile_id": "40019c2b-..." }
Response: { "data": { "id": "msg-uuid", "to": [{"status": "queued"}], ... } }
```

Inbound webhook format (JSON POST, NOT form-encoded like Twilio):
```json
{
  "data": {
    "event_type": "message.received",
    "payload": {
      "id": "msg-uuid",
      "from": { "phone_number": "+1XXXXXXXXXX", "carrier": "...", "line_type": "..." },
      "to": [{ "phone_number": "+17377474737" }],
      "text": "message body",
      "media": [],
      "type": "SMS"
    }
  }
}
```

Webhook signature verification (Ed25519):
- Headers: `telnyx-signature-ed25519` (Base64 signature), `telnyx-timestamp` (Unix timestamp)
- Signed payload: `${timestamp}|${rawBody}`
- Verify using Ed25519 with public key from `telnyx_config.public_key`
- Currently disabled in deployed function pending 10DLC approval and testing

**Key differences from Twilio (for future provider swaps):**
- Auth: Bearer token (Twilio uses Basic auth with AccountSID:AuthToken)
- Outbound: JSON body (Twilio uses form-encoded)
- Inbound: JSON webhook (Twilio uses form-encoded + expects TwiML XML response)
- Concept: Messaging Profile — numbers must be assigned to a profile that has the webhook URL
- Edge function deployed with `--no-verify-jwt` (Telnyx can't send Supabase JWT)

**Outbound SMS Flow:**
1. Admin triggers notification (pipeline action, manual compose, or bulk)
2. Client-side `sms-service.js` calls `send-sms` Edge Function
3. Edge Function reads Telnyx config from `telnyx_config` table
4. If `test_mode=true`: logs message to `sms_messages` with status `test`, skips Telnyx API
5. Otherwise: calls Telnyx Messages API with Bearer token auth
6. Logs message to `sms_messages` table with Telnyx message ID and status
7. Returns `{success, id}` to client

**Inbound SMS Flow:**
1. Tenant sends SMS to +17377474737
2. Telnyx forwards to `telnyx-webhook` Edge Function (JSON POST)
3. Edge Function parses `data.payload.from.phone_number`, `data.payload.text`, `data.payload.id`, media
4. Looks up sender phone number in `people` table (last 10 digits comparison)
5. Stores message in `sms_messages` with `direction='inbound'`
6. Returns `200 OK` with `{ok: true}` JSON (no auto-reply)
7. Admin sees inbound message in Settings → Inbound SMS section

**SMS Types (templates in send-sms Edge Function):**
- `payment_reminder` - Friendly rent reminder with amount and due date
- `payment_overdue` - Overdue notice with days overdue and late fee
- `payment_received` - Payment confirmation
- `deposit_requested` - Deposit request with total due
- `deposit_received` - Deposit payment confirmation
- `lease_sent` - Lease sent for e-signature notification
- `lease_signed` - Lease signed confirmation
- `move_in_confirmed` - Welcome message with rental details
- `general` - Ad-hoc message from admin compose
- `bulk_announcement` - Broadcast to all active tenants

**SMS Service Usage (client-side):**
```javascript
import { smsService } from '../shared/sms-service.js';

// Send to individual tenant
await smsService.sendPaymentReminder(tenant, amount, dueDate, period);

// Send ad-hoc message
await smsService.sendGeneral(tenant, "Your package has arrived at the front office.");

// Send bulk announcement
await smsService.sendBulk('bulk_announcement', recipients, { message: "Community event tonight at 6pm!" });

// Get conversation thread
const messages = await smsService.getConversation(personId);

// Get recent inbound messages
const inbound = await smsService.getRecentInbound(50);
```

**Admin UI:**
- Settings tab: Telnyx test/live mode toggle, phone number display, compose + bulk SMS buttons
- Compose SMS modal: Recipient dropdown (active tenants), message textarea with char counter, conversation thread
- Bulk SMS modal: Message textarea, recipient preview list, send-to-all with progress
- Inbound SMS section: List of recent inbound messages with sender name and timestamp

**Telnyx Portal Configuration:**
- Phone Number: +17377474737
- Messaging Profile: "AlpacApps" (ID: `40019c2b-034b-4d3f-9eae-e00a13122927`)
- Profile > Inbound tab > Webhook URL: `https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/telnyx-webhook`
- Numbers > My Numbers > +17377474737 must be assigned to "AlpacApps" messaging profile
- 10DLC: Must be registered in Messaging > Compliance before SMS works

### Error Monitoring
- Client-side errors captured via `shared/error-logger.js`
- Errors stored in `error_logs` table for analysis
- Daily digest email sent via `error-report` Edge Function
- Triggered automatically when users visit the consumer spaces page
- Recipient: `alpacaautomatic@gmail.com`

**Error Categories Tracked:**
- `upload`: File upload failures (timeouts, network errors, DB errors)
- `media`: Delete, unlink, and reorder failures
- `global`: Uncaught exceptions and unhandled promise rejections

**Querying Errors:**
```sql
-- Recent errors
SELECT * FROM error_logs ORDER BY created_at DESC LIMIT 50;

-- Errors by category
SELECT category, code, COUNT(*) as count
FROM error_logs
WHERE created_at > NOW() - INTERVAL '7 days'
GROUP BY category, code
ORDER BY count DESC;
```

## Contacts & Accounts

| Service | Account |
|---------|---------|
| GitHub | rsonnad |
| Supabase | (Rahul's account) |
| Hostinger | alpacaplayhouse@gmail.com |
| DigitalOcean | wingsiebird@gmail.com — account archived 2026-10 (no servers) |
| Oracle Cloud | wingsiebird@gmail.com (alpacapps-ops) |

## Recent Features

### Space Archiving
Spaces can be soft-deleted via archive/unarchive. Archived spaces have `is_archived = true` and are filtered out of all views.

### Admin UI Improvements
- **Lightbox**: Click any photo to view full-size in overlay
- **Drag-and-drop**: Reorder photos by dragging
- **Toast notifications**: Non-blocking success/error messages
- **Table view**: Alternative list view with thumbnails
- **Inline tag editing**: Add tags directly in the UI

### Management Dashboard
Located at `/spaces/admin/manage.html` with tabs for:
- **Spaces**: Space management with archive/unarchive
  - Filters: Search text, Parent Area dropdown, Dwelling/Non-dwelling checkboxes
  - Shows thumbnails, type badge, and Edit button for each space
  - Edit button links to main admin page with `?edit=<id>` to auto-open modal
- **Rentals**: Kanban-style rental application pipeline
  - Stages: Applications → Approved → Contract → Deposit → Ready
  - Click card to open detail modal with tabs: Applicant, Terms, Documents, Deposits, Rent, History
  - Documents tab: Preview/Generate lease PDF, send for signature, track signing status
- **Events**: Event hosting request pipeline (parallel to Rentals)
  - Stages: Submitted → Approved → Contract → Deposit → Confirmed
- **Accounting**: Ledger dashboard with Zelle auto-recording
- **Media**: Full media library with tagging and filtering
- **Users**: User management + invitations (name, email, phone, role assignment)
- **Voice**: Voice assistant config + call logs (Vapi integration)
- **FAQ/AI**: FAQ configuration + PAI settings
- **Hours**: Associate work tracking management (view entries, set rates, process payouts)
- **SMS**: SMS conversation viewer for tenant communications
- **Templates**: Lease and event agreement template editor (Markdown + {{placeholders}})
- **Settings**: System configuration
  - Lease Template Editor: Markdown with {{placeholders}}, validation, version history
  - SignWell Configuration: API key, test mode toggle
  - Telnyx SMS: test/live mode toggle, phone number display

### Smart Payment Recording (AI-Assisted)
Intelligent payment matching using Google Gemini AI:
1. OpenClaw receives bank notification text (e.g., "ZELLE FROM KYMBERLY DELIOU$1,195.00")
2. Sends to `record-payment` Edge Function
3. System checks cached sender mappings first (instant lookup)
4. If no cache hit, tries exact name match against tenants
5. If no exact match, calls Gemini AI for fuzzy matching:
   - Handles name variations (Kym = Kymberly, Bob = Robert)
   - Considers payment amount vs rent/deposit amounts
   - Returns confidence score (0.00-1.00)
6. High confidence (≥85%) → auto-records payment, saves mapping for future
7. Low confidence → creates `pending_payment` for admin review
8. Admin can manually match via `resolve-payment` Edge Function
9. Manual matches are cached, so future payments auto-match

**Key benefit:** First payment from a sender may need AI/manual matching. All subsequent payments from the same sender are instant (cached lookup, no AI cost).

### Rental Application Flow

**Application Submission** (`/spaces/apply/`):
1. Applicant fills out form with personal info, desired space, move-in date, term
2. Application fee section shows default amount (from `fee_settings` table)
3. Optional: Enter discount code to reduce/waive fee
   - Code validation happens via Supabase query
   - If code sets price to $0, Square form is hidden
4. If fee > $0, Square card form appears
5. On submit: Card tokenized client-side → Edge Function processes payment
6. Application created with fee tracking columns:
   - `application_fee_paid` (boolean)
   - `application_fee_amount` (actual amount charged)
   - `application_fee_code` (code used, if any)
7. Success screen shows application summary
8. Admin notification email sent

**Admin Pipeline** (`/spaces/admin/manage.html` → Rentals tab):
1. **Applications**: Review submitted applications
   - Application fee status shown in Deposits tab
   - Green banner shows fee amount and credit calculation
2. **Approved**: Set terms (space, rate, move-in, deposits)
   - Security deposit: Optional, due at move-in
   - Reservation deposit: Defaults to one month's rent, due after signing, credited to first month
3. **Contract**: Generate lease PDF, send for signature via SignWell
   - Lease shows application fee credit if paid
   - `{{application_fee_credit}}` placeholder populated with credit text
   - `{{first_month_due}}` = Monthly rate - Application fee
4. **Deposit**: Track reservation deposit payment
5. **Ready**: All deposits received, ready for move-in

**Post-Signature Email** (via SignWell webhook):
When tenant signs lease, automated email sent with:
- Congratulations message with space name
- Reservation deposit amount due
- Payment options (Venmo, Zelle, etc. from `payment_methods` table)
- Move-in date and monthly rent summary
- Instructions to include name and "Reservation Deposit" in memo

### Event Hosting Flow

**Event Request Submission** (`/spaces/hostevent/`):
1. Host fills out form with event details, staffing contacts, space requests
2. Acknowledges all venue policies (10 checkboxes)
3. Deposit section shows only the Reservation Deposit:
   - Reservation Deposit (default from `fee_settings`, e.g., $95)
   - Note displayed: Cleaning deposit ($195) and rental fee ($295) are due 7 days before event
4. Optional: Enter partner code for reservation deposit
   - Codes set actual prices (code with $0 = waived)
5. If reservation deposit > $0, Square card form appears
6. On submit: Square payment for reservation deposit only
7. Event request created with deposit tracking columns:
   - `reservation_deposit_amount`, `reservation_deposit_code`
   - `deposit_status` ('pending', 'paid', 'waived', 'failed')
   - `square_payment_id`, `square_receipt_url`
8. Success screen shows request summary with note about outstanding fees

**Fee Timing:**
- **At application**: Reservation deposit ($95) collected via Square
- **7 days before event**: Cleaning deposit ($195) + Rental fee ($295) due via Venmo/Zelle/etc.
- **10 days before event**: Automated email reminder sent for outstanding fees
- **After event**: Cleaning deposit and reservation deposit refunded if venue is clean

**Admin Pipeline** (`/spaces/admin/manage.html` → Events tab):
1. **Submitted**: Review event requests
   - Click card to open detail modal with tabs: Event Info, Terms, Documents, Deposits
2. **Approved**: Confirm spaces, adjust fees if needed
   - Terms tab: Set rental fee, reservation deposit, cleaning deposit
3. **Contract**: Generate event agreement PDF, send for signature
   - Documents tab: Preview Agreement → Generate PDF → Send for Signature
   - Agreement shows reservation deposit credit if paid via Square
   - `{{rental_fee}}` = Full rental amount (e.g., $295)
   - `{{reservation_fee_credit}}` = Credit text if deposit paid
   - `{{rental_fee_due}}` = Rental fee - Reservation deposit
4. **Deposit**: Track all fee payments (cleaning deposit + rental fee due 7 days before event)
   - Deposits tab shows all payment statuses
5. **Confirmed**: All payments received, event confirmed

**Post-Signature Email** (via SignWell webhook):
When host signs event agreement, automated email sent with:
- Congratulations message with event name
- Outstanding fees: cleaning deposit + rental fee amounts
- Total due with payment due date (7 days before event)
- Note about cleaning deposit refundability
- Payment options from database
- Event details summary
- Reminders about setup crew, directions page, cleanup deadline

**Payment Reminder Email** (via `event-payment-reminder` Edge Function):
Automated daily cron job (2 PM UTC / 9 AM CT) checks for events 10 days out:
- Queries `event_hosting_requests` for events with `event_date` = today + 10 days
- Filters for approved, non-archived events with unpaid cleaning deposit or rental fee
- Sends reminder email with outstanding fee breakdown and payment options
- Records `payment_reminder_sent_at` timestamp on the event request

### Lease Agreement System
Database-driven lease generation replacing manual Claude Skill workflow:
1. Templates stored in `lease_templates` table (Markdown with `{{placeholders}}`)
2. Active template loaded when viewing application Documents tab
3. Client-side PDF generation using jsPDF
4. PDFs stored in `lease-documents` Supabase storage bucket
5. SignWell integration for e-signatures (API + webhook)
6. Signed PDFs stored back in Supabase, linked to application

### SignWell Webhook

The webhook (`/functions/v1/signwell-webhook`) handles both rental and event agreements:

**When document is signed:**
1. Receives `document_completed` event from SignWell
2. Checks both `rental_applications` and `event_hosting_requests` for matching document ID
3. Downloads signed PDF from SignWell API
4. Uploads to Supabase storage (`lease-documents/signed/`)
5. Updates application status to "signed"
6. Fetches payment methods from database
7. Sends appropriate email based on document type:
   - Rental: Reservation deposit request with move-in details
   - Event: Outstanding fees (cleaning deposit + rental fee) with payment deadline (7 days before event)

### Early Exit Feature
When a tenant wants to leave before their assignment ends:
1. Admin sets `desired_departure_date` in the space detail modal
2. Date is saved but NOT yet visible to consumers
3. Admin clicks "List" button to publish the early exit
4. Only when `desired_departure_listed=true` does the date affect consumer availability
5. Changing the date resets `desired_departure_listed` to false (requires re-listing)

### Edge Function Deployment

To deploy Supabase Edge Functions:
```bash
# Login (one-time)
npx supabase login

# Deploy functions
npx supabase functions deploy record-payment --project-ref aphrrfprbixmhissnjfn
npx supabase functions deploy resolve-payment --project-ref aphrrfprbixmhissnjfn
npx supabase functions deploy signwell-webhook --project-ref aphrrfprbixmhissnjfn
npx supabase functions deploy event-payment-reminder --project-ref aphrrfprbixmhissnjfn

# Set secrets (one-time)
npx supabase secrets set GEMINI_API_KEY=your_key_here --project-ref aphrrfprbixmhissnjfn
```

## Bug Reporter Extension & Auto-Fix System

An automated bug reporting and fixing pipeline. Testers use a Chrome extension to capture annotated screenshots and submit bug reports. A worker on the Hostinger VPS picks up reports, runs Claude Code to fix the bug, pushes to GitHub, and emails the reporter.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           BUG FIX PIPELINE                                  │
│                                                                             │
│  Chrome Extension → Supabase (store report + screenshot) → DO Worker       │
│                                                              ↓              │
│                                                         Claude Code CLI     │
│                                                              ↓              │
│                                                         git push main       │
│                                                              ↓              │
│                                                         Email reporter      │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Chrome Extension (`bug-reporter-extension/`)

**Files:**
- `manifest.json` - Manifest V3, permissions: activeTab, tabs
- `popup.html` - Main UI
- `popup.js` - Screenshot capture, annotation canvas, submit logic
- `popup.css` - Styling
- `icons/` - Extension icons (16, 48, 128px)
- `install.html` - User-facing installation guide

**Features:**
- Captures visible tab via `chrome.tabs.captureVisibleTab()`
- Canvas-based annotation tools: freehand draw, arrow, text, rectangle
- Color picker and undo/clear controls
- Reporter name/email saved in localStorage
- Submits to Supabase: screenshot → Storage bucket, report → `bug_reports` table

**Installation (for testers):**
1. Download/clone repo
2. Go to `chrome://extensions/`
3. Enable Developer Mode
4. Click "Load unpacked" → select `bug-reporter-extension` folder
5. Pin extension to toolbar

**Usage:**
1. Navigate to page with bug
2. Click extension icon → "Capture Screenshot"
3. Annotate screenshot to highlight the issue
4. Click "Next" → fill in name, email, description
5. Click "Submit Bug Report"
6. Receive confirmation email, then fix status email when processed

### Database Schema (Bug Reports)

**Table: `bug_reports`**
```sql
CREATE TABLE bug_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  reporter_name TEXT NOT NULL,
  reporter_email TEXT NOT NULL,
  description TEXT NOT NULL,
  screenshot_url TEXT NOT NULL,          -- Supabase Storage URL
  page_url TEXT,                         -- URL where bug was found
  status TEXT DEFAULT 'pending'          -- pending, processing, fixed, failed, skipped
    CHECK (status IN ('pending', 'processing', 'fixed', 'failed', 'skipped')),
  fix_summary TEXT,                      -- Claude Code's summary of what was fixed
  fix_commit_sha TEXT,                   -- Git commit hash
  error_message TEXT,                    -- If fix failed
  processed_at TIMESTAMPTZ,
  notified_at TIMESTAMPTZ                -- When email was sent
);
```

**Storage Bucket:** `bug-screenshots` (public read, anon insert)

### Bug Scout Service (`bug-fixer/`)

**Location:** Hostinger VPS (`srv1433869`, 93.188.164.224)

**Files:**
- `bug_scout.js` - Main polling loop and Claude Code execution
- `package.json` - Dependencies (@supabase/supabase-js)
- `install.sh` - Server setup script
- `bug-fixer.service` - systemd unit file

**Bug Scout Flow:**
1. Poll Supabase every 30s for `status = 'pending'` reports (oldest first)
2. Mark report as `processing`
3. Send confirmation email to reporter
4. `git pull` latest code
5. Download screenshot from Supabase Storage
6. Run Claude Code CLI with the bug description and screenshot path (no git access — Claude only edits files)
7. If changes were made: create `bugfix/YYYYMMDD-{id}` branch → commit → push branch → merge to main (with version bump)
8. Update report: `status = 'fixed'`, `fix_summary`, `fix_commit_sha`, `fix_branch`
9. Email reporter with fix details
10. Take verification screenshot after GitHub Pages deploy (90s wait)
11. If failed: `status = 'failed'`, `error_message`, email failure notice

**Claude Code Invocation:**
Uses `spawn` (not `exec` or `execFile`) for proper argument handling with multiline prompts:
```javascript
const args = [
  '-p', prompt,
  '--allowedTools', 'Edit,Write,Read,Glob,Grep,Bash(git:*)',
  '--max-turns', '25',
  '--output-format', 'json',
  '--dangerously-skip-permissions',
];
const child = spawn('claude', args, {
  cwd: REPO_DIR,
  env: { ...process.env, CI: 'true', HOME: '/home/bugfixer' },
  stdio: ['pipe', 'pipe', 'pipe'],
  timeout: 300000, // 5 minutes
});
```

**Why spawn, not execFile:** `execFile`/`execFileAsync` can fail silently with multiline prompts containing special characters. `spawn` properly separates the binary from arguments without shell interpolation, streams stdout/stderr for real-time logging, and handles long-running processes better.

**Processing lock:** Only one bug report is processed at a time. If the worker is already processing a report when the poll timer fires, it skips that poll cycle.

### Server Setup Guide

**Critical gotchas discovered during setup:**

1. **Non-root user required:** Claude Code CLI rejects `--dangerously-skip-permissions` when run as root. Must create a dedicated user:
   ```bash
   useradd -m -s /bin/bash bugfixer
   ```

2. **HOME environment variable:** systemd doesn't set HOME by default. Must explicitly set in service file:
   ```ini
   [Service]
   User=bugfixer
   Environment=HOME=/home/bugfixer
   ```

3. **SSH deploy key for git push:** The bugfixer user needs SSH access to GitHub:
   ```bash
   # Generate deploy key
   ssh-keygen -t ed25519 -f /home/bugfixer/.ssh/github_deploy -N ""

   # Add public key to GitHub repo as deploy key (with write access)
   cat /home/bugfixer/.ssh/github_deploy.pub

   # Create SSH config
   cat > /home/bugfixer/.ssh/config << 'EOF'
   Host github.com
     HostName github.com
     User git
     IdentityFile /home/bugfixer/.ssh/github_deploy
     IdentitiesOnly yes
   EOF

   chown -R bugfixer:bugfixer /home/bugfixer/.ssh
   chmod 600 /home/bugfixer/.ssh/*
   ```

4. **CLAUDE.md not in git:** The project's CLAUDE.md contains database credentials and is gitignored. Must manually copy to the server:
   ```bash
   scp CLAUDE.md root@your-server:/opt/bug-fixer/repo/
   ```

5. **Anthropic API key:** Must be in environment:
   ```bash
   echo "ANTHROPIC_API_KEY=your-key-here" >> /opt/bug-fixer/.env
   ```

6. **File permissions:** Worker files must be owned by bugfixer:
   ```bash
   chown -R bugfixer:bugfixer /opt/bug-fixer
   ```

7. **Git remote must use SSH (not HTTPS):** The deploy key only works with SSH URLs:
   ```bash
   cd /opt/bug-fixer/repo
   git remote set-url origin git@github.com:rsonnad/alpacapps.git
   ```

8. **Git user config for commits:** The worker commits as "Bug Fixer Bot":
   ```bash
   cd /opt/bug-fixer/repo
   git config user.name "Bug Fixer Bot"
   git config user.email "bugfixer@alpacaplayhouse.com"
   ```

9. **Claude Code needs writable home dir:** Claude Code stores config/cache in `~/.claude`. The `bugfixer` home dir must exist and be writable.

10. **Supabase prerequisites:** The `bug_reports` table and `bug-screenshots` storage bucket must exist. Create them via the Supabase dashboard or SQL editor. The `send-email` Edge Function must have the `bug_report_received`, `bug_report_fixed`, and `bug_report_failed` email templates.

11. **Deploying Bug Scout updates:** After editing bug_scout.js locally, scp and restart:
    ```bash
    scp -i ~/.ssh/sponic_hostinger bug-fixer/bug_scout.js root@93.188.164.224:/opt/bug-fixer/bug_scout.js
    ssh -i ~/.ssh/sponic_hostinger root@93.188.164.224 "chown bugfixer:bugfixer /opt/bug-fixer/bug_scout.js && systemctl restart bug-fixer"
    ```

**Full Setup Script (`install.sh`):**
```bash
#!/bin/bash
set -e

# Create user
useradd -m -s /bin/bash bugfixer || true

# Create directories
mkdir -p /opt/bug-fixer
chown bugfixer:bugfixer /opt/bug-fixer

# Clone repo (as bugfixer user)
su - bugfixer -c "git clone git@github.com:rsonnad/alpacapps.git /opt/bug-fixer/repo"

# Install dependencies
cd /opt/bug-fixer
npm install @supabase/supabase-js

# Create .env file (must be populated manually)
cat > /opt/bug-fixer/.env << 'EOF'
SUPABASE_URL=https://aphrrfprbixmhissnjfn.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
ANTHROPIC_API_KEY=your-anthropic-key
REPO_DIR=/opt/bug-fixer/repo
POLL_INTERVAL_MS=30000
MAX_FIX_TIMEOUT_MS=300000
EOF
chown bugfixer:bugfixer /opt/bug-fixer/.env

# Install Claude Code CLI globally
npm install -g @anthropic-ai/claude-code

# Copy and enable systemd service
cp /opt/bug-fixer/repo/bug-fixer/bug-fixer.service /etc/systemd/system/
systemctl daemon-reload
systemctl enable bug-fixer
systemctl start bug-fixer
```

**systemd Service File (`bug-fixer.service`):**
```ini
[Unit]
Description=AlpacApps Bug Fixer Worker
After=network.target

[Service]
Type=simple
User=bugfixer
Environment=HOME=/home/bugfixer
WorkingDirectory=/opt/bug-fixer
EnvironmentFile=/opt/bug-fixer/.env
ExecStart=/usr/bin/node /opt/bug-fixer/bug_scout.js
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal
SyslogIdentifier=bug-fixer

[Install]
WantedBy=multi-user.target
```

**Useful Commands:**
```bash
# View logs
journalctl -u bug-fixer -f

# Restart service
systemctl restart bug-fixer

# Check status
systemctl status bug-fixer

# Test Claude Code manually (as bugfixer user)
su - bugfixer -c "cd /opt/bug-fixer/repo && claude -p 'Say hello' --max-turns 1 --output-format json --dangerously-skip-permissions"
```

### Email Notifications

Three email templates added to `send-email` Edge Function:

1. **`bug_report_received`** - Sent when processing starts
   - Subject: "Bug Report Received"
   - Confirms report is being processed

2. **`bug_report_fixed`** - Sent when bug is fixed
   - Subject: "Bug Fixed: [description]"
   - Includes fix summary and commit link

3. **`bug_report_failed`** - Sent when fix fails
   - Subject: "Bug Report Update: Could not auto-fix"
   - Includes error message and suggestion for manual investigation

All bug emails CC the admin (`alpacaautomatic@gmail.com`).

### Hosting & Infrastructure

| Component | Location |
|-----------|----------|
| Chrome Extension | Local install (not published to Chrome Web Store) |
| Bug Reports DB | Supabase `bug_reports` table |
| Screenshots | Supabase Storage `bug-screenshots` bucket |
| Worker Service | Hostinger VPS (same as OpenClaw) |
| Email Delivery | Resend (via `send-email` Edge Function) |

## Home Automation

Programmatic control of on-premise hardware (Sonos speakers, UniFi network, cameras) via a dedicated Mac acting as a local bridge.

See `HOMEAUTOMATION.md` for full documentation and `HOMEAUTOMATION.local.md` for credentials.

```
Hostinger VPS ── Tailscale VPN ────► Almaca (home server)
                                          │
                                    LAN (192.168.1.0/24)
                                          │
                       ┌──────────┬───────┼───────┬───────────┐
                       ▼          ▼       ▼       ▼           ▼
                 Sonos (12)   UDM Pro  Cameras  Nest (3)  LG Laundry
                 :5005 API    :443 API :7441     SDM API   ThinQ API
                                       RTSP
                 go2rtc :1984 (HLS restream)
                 talkback-relay :8902 (FFmpeg audio)
```

### Components

| Component | Location | Purpose |
|-----------|----------|---------|
| Alpuca | On-premise, Black Rock City WiFi | Runs Sonos API, HAOS VM, Cloudflare tunnel |
| node-sonos-http-api | Alpuca :5005 | REST API for 14 Sonos speaker zones |
| go2rtc | Almaca :1984 | RTSP→HLS restreaming from UniFi Protect |
| talkback-relay | Almaca :8902 | WebSocket→FFmpeg→UDP two-way camera audio |
| Tailscale | Hostinger VPS + Almaca | Encrypted mesh VPN for remote access |
| Caddy | Hostinger VPS | Reverse proxy: cam.alpacaplayhouse.com → go2rtc |
| UniFi Network API | UDM Pro :443 | Firewall, DHCP, WiFi management |
| UniFi Protect | UDM Pro :7441 | Camera RTSP streams + snapshot API |
| Uptime Kuma | Almaca :3001 | Service health monitoring |

### Unified Lighting Control Plane (in progress)

- Resident UI calls `home-assistant-control` for logical room groups.
- Backend action set: `list_groups`, `list_entities`, `sync_entities`, `get_group_state`, `set_power`, `set_brightness`, `set_color`, `activate_scene`.
- HA-first design with adapter fallbacks:
  - `home_assistant` targets for HA entities/groups (target state)
  - `wiz_proxy` for WiZ UDP bulbs during migration
  - `govee_cloud` for non-Matter Govee groups during migration
- Current HA state in this environment: no `light.*` entities discovered yet; groups are operating via `wiz_proxy` fallback where configured.

### Alexa Voice Control (custom skill path)

- Edge function: `alexa-room-control`
- Invocation model (current): `pai bot` (custom skill)
- Intents: on/off, brightness, color; optional room slot.
- Room resolution priority:
  1. Explicit room slot (`master pasture`, `bathroom`, etc.)
  2. Mapped `alexa_device_room_map` device context
  3. Default room fallback (`master_pasture`)
- Hierarchy-aware routing:
  - Uses `spaces` parent/child + `lighting_groups.space_id` to resolve nested room phrases (for example bathroom within master pasture context).
  - If a child room group is missing, falls back to parent room group.
- Operational note: phrases like "turn lights off" without skill invocation are Alexa native Smart Home and require an Alexa Routine bridge to call the custom skill command.
- Current pilot data:
  - Space `Master Bathroom` created as child of `Master Pasture Suite`.
  - Lighting group `master_bathroom` is active and linked to that child space.
  - `master_bathroom` currently uses temporary copied WiZ targets from `master_pasture` until bathroom-only bulbs are identified.

### Sonos Rooms (12 zones)

Outhouse, Living Sound, SkyBalcony Sound, MasterBlaster, Pequeno, Dining Sound, Garage Bridge, Front Outside Sound, DJ, Backyard Sound, Skyloft Sound, garage outdoors

## Nest Thermostats

3 Google Nest thermostats controlled via the Google Smart Device Management (SDM) API.

### Architecture

```
Browser → nest-control Edge Function → Google SDM API
                │                            │
                └── nest_config (OAuth) ─────┘
                    (refresh_token → access_token auto-refresh)
```

### Devices

| Room | LAN IP | SDM Device ID |
|------|--------|---------------|
| Master | 192.168.1.111 | Populated after OAuth setup |
| Kitchen | 192.168.1.139 | Populated after OAuth setup |
| Skyloft | 192.168.1.249 | Populated after OAuth setup |

### Database Tables

- `nest_config` (single row, id=1) — Google OAuth credentials, access/refresh tokens, test mode
- `nest_devices` — Cached thermostat info with `last_state` JSONB for instant page loads
- `thermostat_rules` — Future rules engine schema (schedule, temp triggers, weather triggers)

### Edge Function: `nest-control`

| Action | Role | Description |
|--------|------|-------------|
| `listDevices` | resident+ | List all SDM devices |
| `getDeviceState` | resident+ | Get single device state, caches in `nest_devices.last_state` |
| `getAllStates` | resident+ | Get all active thermostat states in parallel |
| `setTemperature` | resident+ | Set target temp (F→C conversion) |
| `setMode` | resident+ | Set mode: HEAT, COOL, HEATCOOL, OFF |
| `setEco` | resident+ | Toggle eco: MANUAL_ECO or OFF |
| `oauthCallback` | admin | Exchange OAuth code for tokens (one-time setup) |

### OAuth Setup (one-time)

1. Google Cloud Console: enable SDM API, create OAuth 2.0 Web client
2. Device Access Console: register ($5), create project, link OAuth client
3. Insert `google_client_id`, `google_client_secret`, `sdm_project_id` into `nest_config`
4. Deploy edge function: `supabase functions deploy nest-control`
5. Admin visits Climate tab → Settings → "Authorize Google Account"
6. Click "Discover Devices" to populate `nest_devices` table

## Weather Forecast

48-hour weather forecast on the Climate page via OpenWeatherMap.

### Architecture

```
Browser → OpenWeatherMap API (client-side, no edge function)
              │
              └── weather_config table (API key, lat/lon)
```

### Display

1. **Rain windows summary** — Condensed view of when rain is expected (e.g., "Today 2 PM - 5 PM, 70% chance")
2. **Hourly detail** — Expandable bar chart showing temp + precipitation probability per hour, grouped by day

### Configuration

- `weather_config` table (single row, id=1)
- Location: 160 Still Forest Dr, Cedar Creek, TX (lat: 30.13, lon: -97.46)
- Supports One Call API 3.0 with 2.5 free tier fallback
- Rain threshold: 30% probability of precipitation

## Resident Pages

All resident pages live in `/residents/` and share:
- `shared/resident-shell.js` — Auth flow, tab navigation (Cameras, Climate, Lighting, Music, Laundry, Cars), toast notifications, PAI widget injection
- `residents/residents.css` — Shared CSS for all resident pages
- Tab nav auto-rendered by `initResidentPage({ activeTab, requiredRole, onReady })`
- Role hierarchy: admin > staff > resident = associate
- Admin-only sections use `.admin-only` CSS class, shown when `body.is-admin`

### Resident Page Tabs
| Tab | Page | Key Features |
|-----|------|-------------|
| Cameras | `cameras.html` | Live HLS feeds, PTZ controls, lightbox, two-way talkback |
| Climate | `climate.html` | Nest thermostat controls, 48-hour weather forecast |
| Lighting | `lighting.html` | Unified room groups (HA primary, WiZ/Govee fallback), plus existing Govee controls |
| Music | `sonos.html` | Sonos zone playback, volume, favorites, grouping |
| Laundry | `laundry.html` | LG washer/dryer status, progress bars, push notifications |
| Cars | `cars.html` | Tesla vehicle data, lock/unlock, flash, battery status |
| Profile | `profile.html` | Avatar, bio, social links, privacy settings |

### Associate Pages

Associate pages live in `/associates/`:
- `worktracking.html` — Clock in/out, running timer, work photos, manual entry, payment preferences
- Uses same auth pattern as resident pages but with `associate+` role

### Edge Function Pattern (resident pages)

All resident-facing edge functions follow the same pattern:
1. Verify Bearer token (Supabase session)
2. Check `app_users` role (resident+ or staff+ depending on function)
3. Read config from single-row config table
4. Proxy request to external API
5. Return response

## Hostinger VPS (OpenClaw)

OpenClaw v2026.2.23 runs as a Docker container on the Hostinger VPS (`93.188.164.224`). It is an AI chatbot gateway that connects to multiple channels (Discord, WhatsApp, Telegram, Slack, etc.) using Gemini as the LLM provider.

| Component | Details |
|-----------|---------|
| Docker Compose | `/docker/openclaw-vnfd/docker-compose.yml` |
| Environment | `/docker/openclaw-vnfd/.env` |
| Container | `openclaw-vnfd-openclaw-1` |
| Image | `ghcr.io/hostinger/hvps-openclaw:latest` |
| Ports | `43414` (proxy) → `18789` (gateway) |
| LLM | Gemini 2.5 Flash (primary), 3 other Gemini models |
| MCP | `hostinger-api-mcp` in `.mcp.json` for Claude Code management |

**Note:** OpenClaw's `server.mjs` startup script regenerates config files from environment variables on every restart. Config changes MUST go through the `.env` file.

## Cloudflare Workers on alpacaplayhouse.com

The site is GitHub Pages behind Cloudflare. Two Workers sit on narrow routes; everything else is plain Pages.

| Worker | Route | Job |
|---|---|---|
| `bot-feedback-alpacaplayhouse` (`cloudflare/bot-feedback/`) | `/bots/feedback*` | Forwards bot POSTs to the `bot-feedback` edge function |
| `rentals-og-alpacaplayhouse` (`cloudflare/rentals-og/`) | `/rentals/*` (acts only on `/rentals/` and `/rentals/index.html`) | Rewrites title/OG/Twitter tags per space when `?space=` or `?id=` is present |

Deploy from the Worker's folder with `npx wrangler deploy` (AlpacApps account `9cd3a280…`).

## Hostinger VPS Workers

All background workers run on the Hostinger VPS (`srv1433869`, 93.188.164.224) as systemd services. The old DigitalOcean droplet is gone (account archived 2026-10).

**Claude CLI auth:** `bug-fixer` and `feature-builder` run `claude` as the `bugfixer` user, authenticated by `CLAUDE_CODE_OAUTH_TOKEN` in each service's `/opt/<service>/.env` (a long-lived token from `claude setup-token`, set 2026-10-09). If jobs fail with "Not logged in · Please run /login", that token has expired: mint a new one and replace it in both `.env` files, then restart both services.

| Service | User | Location | Purpose | Poll Interval |
|---------|------|----------|---------|---------------|
| `bug-fixer` | bugfixer | `/opt/bug-fixer/` | Auto-fix bug reports via Claude Code | 30s |
| `feature-builder` | bugfixer | `/opt/feature-builder/` | PAI feature requests via Claude Code | 10s |
| `tesla-poller` | bugfixer | `/opt/tesla-poller/` | Tesla Fleet API vehicle data | 5 min |
| `image-gen` | bugfixer | `/opt/image-gen/` | Gemini image generation queue | 10s |
| `lg-poller` | bugfixer | `/opt/lg-poller/` | LG ThinQ laundry status | 30s |

## Mobile App (iOS & Android)

Native mobile apps for residents, built with Capacitor wrapping a mobile-first single-page web app.

### Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    MOBILE APP STACK                          │
│                                                             │
│  ┌─────────────────────────────────────────────────────┐    │
│  │  Native Shell (Capacitor 8)                         │    │
│  │  iOS: Swift/Xcode   Android: Kotlin/Android Studio  │    │
│  │  ─────────────────────────────────────────────────  │    │
│  │  WebView loads: mobile/app/index.html               │    │
│  │                                                     │    │
│  │  ┌───────────────────────────────────────────────┐  │    │
│  │  │  Mobile SPA (vanilla HTML/CSS/JS)             │  │    │
│  │  │                                               │  │    │
│  │  │  mobile-app.js (orchestrator)                 │  │    │
│  │  │    ├── Auth (inline login, Google OAuth)      │  │    │
│  │  │    ├── Tab navigation (CSS-based switching)   │  │    │
│  │  │    └── Lazy-loaded tab modules:               │  │    │
│  │  │        ├── cameras-tab.js → camera-data.js    │  │    │
│  │  │        ├── music-tab.js   → sonos-data.js     │  │    │
│  │  │        ├── lights-tab.js  → lighting-data.js  │  │    │
│  │  │        ├── climate-tab.js → climate-data.js   │  │    │
│  │  │        └── cars-tab.js    → cars-data.js      │  │    │
│  │  │                                               │  │    │
│  │  │  shared/services/ (data layer, shared w/ web) │  │    │
│  │  │  shared/auth.js, shared/supabase.js           │  │    │
│  │  └───────────────────────────────────────────────┘  │    │
│  └─────────────────────────────────────────────────────┘    │
│                           │                                  │
│                           ▼                                  │
│                    Supabase + Edge Functions                  │
│                    (same backend as web)                      │
└─────────────────────────────────────────────────────────────┘
```

### Tech Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| Native shell | Capacitor 8 | Wraps web content in native WebView |
| UI | Vanilla HTML/CSS/JS | Dark theme, bottom tab bar, no framework |
| Auth | Supabase Auth | Email/password + Google OAuth (inline form, no redirects) |
| Data | Supabase JS SDK | Same client as web app (`shared/supabase.js`) |
| OTA Updates | @capgo/capacitor-updater | Live updates without App Store resubmission |
| Push | @capacitor/push-notifications | FCM (Android) + APNs (iOS) |
| Status bar | @capacitor/status-bar | Dark style, matches app theme |
| Splash screen | @capacitor/splash-screen | 2s auto-hide |

### Configuration

**`mobile/capacitor.config.ts`:**
- App ID: `com.alpacaplayhouse.app`
- App name: "Alpaca Playhouse"
- Web directory: `www/` (built by `copy-web.js`)
- iOS scheme: "Alpaca Playhouse"
- Android: mixed content allowed (for camera HLS streams)

### Key Design Decisions

1. **No page redirects** — Capacitor WebView can't handle multi-page redirects. The mobile app uses an inline login form instead of redirecting to `/login/`. The build script (`copy-web.js`) patches the root `index.html` to serve the mobile SPA directly.

2. **Lazy-loaded tabs** — Tab modules are loaded via dynamic `import()` only when first switched to, keeping initial load fast. Each tab exports an `init(appUser)` function.

3. **Shared data services** — The `shared/services/` directory contains pure data-fetching modules extracted from the web resident pages. Both the web pages and mobile tabs import from the same service modules, ensuring API parity.

4. **CSS-based tab switching** — No router or framework. Tabs are `<section>` elements toggled via `.active` class. Only one tab is visible at a time.

5. **Visibility-based polling** — All polling (cameras, thermostats, cars, etc.) pauses when the app is backgrounded and resumes on foreground, using the `PollManager` class from `shared/services/poll-manager.js`.

### File Structure

```
mobile/
├── capacitor.config.ts          # Capacitor configuration
├── package.json                 # Dependencies (Capacitor plugins)
├── tsconfig.json                # TypeScript config
│
├── scripts/
│   └── copy-web.js              # Build: copies web assets → www/, injects capacitor.js
│
├── app/                         # Mobile-first SPA source
│   ├── index.html               # App shell (overlays + tab sections + bottom nav)
│   ├── mobile.css               # Dark theme styles (all CSS in one file)
│   ├── mobile-app.js            # Orchestrator (auth, tab switching, lazy loading)
│   └── tabs/
│       ├── cameras-tab.js       # HLS camera feeds, quality switching, auto-reconnect
│       ├── music-tab.js         # Sonos zones, play/pause/volume, scenes, favorites
│       ├── lights-tab.js        # Govee groups, on/off, brightness, color presets
│       ├── climate-tab.js       # Nest thermostats, temp +/-, mode, eco toggle
│       └── cars-tab.js          # Tesla vehicles, battery, lock/unlock, flash
│
├── android/                     # Android native project (Android Studio)
│   └── app/src/main/assets/public/  # ← www/ contents synced here
│
├── ios/                         # iOS native project (Xcode)
│   └── App/App/public/          # ← www/ contents synced here
│
└── www/                         # Built output (gitignored, generated by copy-web.js)
```

### Shared Service Modules

The data layer lives in `shared/services/` and is used by both mobile and web:

| Module | Purpose | Used By |
|--------|---------|---------|
| `poll-manager.js` | Reusable polling with visibility-based pause/resume | All tabs |
| `camera-data.js` | Camera stream URLs from `camera_streams` table | Cameras tab |
| `sonos-data.js` | Sonos zone state + control via `sonos-control` edge function | Music tab |
| `lighting-data.js` | Govee device groups + control via `govee-control` edge function | Lights tab |
| `climate-data.js` | Nest thermostat state + control via `nest-control` edge function | Climate tab |
| `cars-data.js` | Tesla vehicle data from `vehicles` + commands via `tesla-command` | Cars tab |
| `laundry-data.js` | LG washer/dryer state via `lg-control` edge function | (web only, not in mobile yet) |

### Build & Development

**Prerequisites:**
- Node.js 18+
- Xcode 15+ (for iOS)
- Android Studio (for Android)
- CocoaPods (iOS, installed via `npx cap sync ios`)

**Build commands (from `mobile/` directory):**
```bash
# Full build: copy web assets → sync to native platforms
npm run sync              # Both platforms
npm run sync:ios          # iOS only
npm run sync:android      # Android only

# Open in IDE
npm run open:ios          # Opens Xcode
npm run open:android      # Opens Android Studio

# Build web assets only (no native sync)
npm run build             # Runs copy-web.js
```

**What `copy-web.js` does:**
1. Cleans `www/` directory
2. Copies 19 directories from project root (shared, residents, assets/branding, mobile/app, etc.)
3. Copies 8 individual files (index.html, favicon, etc.)
4. Injects `<script src="/capacitor.js"></script>` into all HTML files
5. Replaces root `index.html` with the mobile app HTML (fixes relative paths)
6. Patches `login/app.js` redirect target to `/mobile/app/index.html`
7. Skips sensitive files (CLAUDE.md, credentials, documentation)

**Running on device:**
1. `cd mobile && npm run sync`
2. iOS: `npm run open:ios` → Select team in Signing & Capabilities → Press Play (▶)
3. Android: `npm run open:android` → Run on emulator or connected device

### App Store Deployment

| Platform | Status | Details |
|----------|--------|---------|
| Apple App Store | Pending | Apple Developer Program enrollment pending |
| Google Play Store | Not started | $25 one-time registration fee required |

**OTA Updates (Capgo):**
Once published, code-only updates can be pushed without App Store review:
- `@capgo/capacitor-updater` plugin configured with `autoUpdate: true`
- Push web asset updates (HTML/CSS/JS) instantly to all installed apps
- Native plugin changes still require a store submission

### Branding

The mobile app uses the green alpaca head logo:
- **Login screen**: 100px logo with rounded corners above "Alpaca Playhouse" title
- **Loading overlay**: 80px logo above spinner
- **Header bar**: 28px inverted (white) logo next to title text
- **Logo sources**: `/assets/branding/alpaca-head.jpg` (color), `/assets/branding/alpaca-head-inverted.jpg` (white)

## Related Documentation

- `README.md` - Quick setup
- `API.md` - Full REST API reference (centralized API + Edge Function docs)
- `SKILL.md` - OpenClaw integration
- `HOMEAUTOMATION.md` - Home automation system (Sonos, UniFi, cameras)
- `bug-reporter-extension/install.html` - Tester installation guide
- Supabase Dashboard - https://supabase.com/dashboard/project/aphrrfprbixmhissnjfn
