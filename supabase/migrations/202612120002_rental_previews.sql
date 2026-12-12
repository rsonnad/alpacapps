-- Only one owner preview per stage, including when simultaneous workers race.
create unique index if not exists rent_preview_stage_once
on public.payment_reminders(source_id,due_date,escalation_level)
where source_type='rent_tenant' and status in ('preview','pending');

-- Check both possible UTC hours and gate by the Chicago clock for daylight saving.
select cron.unschedule('tenant-rent-reminders-daily')
where exists(select from cron.job where jobname='tenant-rent-reminders-daily');
select cron.schedule('tenant-rent-reminders-daily','0 0,23 * * *',
$$select public.cron_post('https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/payment-overdue-check',
'{"mode":"tenant_rent_reminders","preview_only":true}'::jsonb)
where extract(hour from now() at time zone 'America/Chicago')=18$$);
