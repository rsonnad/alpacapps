-- Run schedule-change notices (weekly-schedule-report, action=changes) every 5 minutes.
-- Applied only after Rahul approved the email (standing review order).
select cron.unschedule('schedule-change-notify')
where exists (select 1 from cron.job where jobname = 'schedule-change-notify');

select cron.schedule(
  'schedule-change-notify',
  '*/5 * * * *',
  $$select public.cron_post('https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/weekly-schedule-report', '{"action":"changes"}'::jsonb)$$
);
