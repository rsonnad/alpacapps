-- Tenant rent reminders (mode tenant_rent_reminders of payment-overdue-check).
-- Who comes from the view current_renters. This table only holds per-renter switches.
-- No row, or send_to_tenant = false, means the reminder goes to the owner as a [PREVIEW].
-- Rows are added by hand (tenant names never live in this repo).

create table if not exists public.rent_reminder_settings (
  source_id      uuid primary key,              -- current_renters.source_id (assignment, vehicle rental or property lease id)
  send_to_tenant boolean not null default false,
  skip_reason    text,                          -- set to leave this renter out entirely (e.g. move-out agreement pending)
  include_lease  boolean not null default false, -- other-property leases are skipped unless this is set
  note           text,
  updated_at     timestamptz not null default now()
);
alter table public.rent_reminder_settings enable row level security;
revoke all on public.rent_reminder_settings from anon, authenticated;

-- 00:00 UTC = 6 PM Central standard time (7 PM during daylight time). Preview-only: every email
-- goes to the owner until this body is changed AND a renter has send_to_tenant = true.
select cron.unschedule('tenant-rent-reminders-daily')
 where exists (select 1 from cron.job where jobname = 'tenant-rent-reminders-daily');
select cron.schedule(
  'tenant-rent-reminders-daily',
  '0 0 * * *',
  $$select public.cron_post('https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/payment-overdue-check', '{"mode":"tenant_rent_reminders","preview_only":true}'::jsonb)$$
);
