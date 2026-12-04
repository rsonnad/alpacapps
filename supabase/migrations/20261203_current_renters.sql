-- Who is renting right now, read live from the lease records (no hand-kept watch list).
--
-- current_renters is a view over three sources:
--   1. assignments      lodging at the Alpaca Playhouse (active, or ended within the last full month)
--   2. vehicle_rentals  car rentals with a monthly rate
--   3. property_leases  leases on other properties (e.g. Sharingwood) that have no space/assignment rows
-- A renter appears when their record starts and drops off on their own once it has been over for
-- more than a full month (kept that long so last month's unpaid rent still shows).
-- The rent-watch digest (payment-overdue-check, mode rent_watch) reads this view.
-- Tenant names and amounts live only in the tables, never in this repo.

create table if not exists public.property_leases (
  id            uuid primary key default gen_random_uuid(),
  property      text not null,                 -- e.g. 'Sharingwood'
  unit          text not null,                 -- e.g. 'Unit 1B'
  tenant_names  text not null,                 -- display, e.g. 'A & B'
  person_ids    uuid[] not null default '{}',  -- people rows, if any
  payer_names   text[] not null default '{}',  -- lowercase substrings matched against payer names
  monthly_rent  numeric(10,2) not null check (monthly_rent > 0),
  due_day       int not null default 1 check (due_day between 1 and 28),
  start_date    date not null,
  end_date      date,                          -- null = open-ended / month-to-month
  signing_id    uuid,                          -- document_signings.id of the signed lease, if any
  notes         text,
  created_at    timestamptz not null default now()
);
alter table public.property_leases enable row level security;
revoke all on public.property_leases from anon, authenticated;

create or replace view public.current_renters with (security_invoker = true) as
with win as (select (date_trunc('month', current_date) - interval '1 month')::date as since)
-- 1. Lodging
select 'lodging'::text as kind,
       a.id as source_id,
       a.person_id,
       trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) as name,
       coalesce((select string_agg(s.name, ', ' order by s.name)
                   from assignment_spaces x join spaces s on s.id = x.space_id
                  where x.assignment_id = a.id), 'Alpaca Playhouse') as rental,
       coalesce(a.monthly_rent, a.rate_amount)::numeric(10,2) as monthly_rent,
       1 as due_day,
       a.start_date,
       a.end_date,
       array[lower(trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')))] as payer_names
  from assignments a
  join people p on p.id = a.person_id, win
 where a.type::text = 'dwelling'
   and not coalesce(a.is_free, false)
   and a.airbnb_uid is null
   and coalesce(a.rate_term::text, 'monthly') = 'monthly'
   and coalesce(a.monthly_rent, a.rate_amount, 0) > 0
   and a.start_date <= current_date
   and ((a.status::text = 'active' and (a.end_date is null or a.end_date >= win.since))
        or (a.status::text = 'completed' and a.end_date >= win.since))
union all
-- 2. Cars
select 'vehicle', vr.id, vr.person_id,
       vr.renter_name,
       coalesce(v.name, 'Vehicle'),
       vr.current_monthly_rate::numeric(10,2),
       1,
       vr.start_date,
       coalesce(vr.end_date, vr.ended_at::date),
       array[lower(trim(vr.renter_name))]
  from vehicle_rentals vr
  left join vehicles v on v.id = vr.vehicle_id, win
 where vr.status in ('active', 'ended')
   and coalesce(vr.current_monthly_rate, 0) > 0
   and vr.start_date <= current_date
   and ((vr.status = 'active' and (vr.end_date is null or vr.end_date >= win.since))
        or (vr.status = 'ended' and coalesce(vr.end_date, vr.ended_at::date) >= win.since))
union all
-- 3. Leases on other properties
select 'lease', l.id, l.person_ids[1],
       l.tenant_names,
       l.property || ' ' || l.unit,
       l.monthly_rent,
       l.due_day,
       l.start_date,
       l.end_date,
       l.payer_names
  from property_leases l, win
 where l.start_date <= current_date
   and (l.end_date is null or l.end_date >= win.since);

revoke all on public.current_renters from anon, authenticated;

-- Records that look like someone living here but are NOT counted above, so a missing tenant shows
-- up in the owner digest instead of silently dropping out (e.g. a prospect who moved in, or an
-- active stay with no rent amount).
create or replace view public.renter_gaps with (security_invoker = true) as
-- Lodging records that look like a tenant but cannot be checked
select a.id as source_id,
       trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) as name,
       coalesce((select string_agg(s.name, ', ' order by s.name)
                   from assignment_spaces x join spaces s on s.id = x.space_id
                  where x.assignment_id = a.id), '?') as rental,
       a.status::text as status,
       a.start_date,
       a.end_date,
       case when a.status::text in ('prospect', 'pending_contract', 'contract_sent')
              then 'still marked ' || a.status::text || ' after the start date'
            when coalesce(a.rate_term::text, 'monthly') <> 'monthly'
              then 'rent is ' || a.rate_term::text || ', which the monthly check does not cover'
            else 'active with no monthly rent amount' end as reason
  from assignments a
  join people p on p.id = a.person_id
 where a.type::text = 'dwelling'
   and a.airbnb_uid is null
   and not coalesce(a.is_free, false)
   and a.start_date <= current_date
   and (a.end_date is null or a.end_date >= current_date - 31)
   and (a.status::text in ('prospect', 'pending_contract', 'contract_sent')
        or (a.status::text = 'active' and (coalesce(a.monthly_rent, a.rate_amount, 0) <= 0
                                            or coalesce(a.rate_term::text, 'monthly') <> 'monthly')))
union all
-- Car rentals still marked active with no monthly rate
select vr.id, vr.renter_name, coalesce(v.name, 'Vehicle'), vr.status, vr.start_date, vr.end_date,
       'car rental still active with no monthly rate'
  from vehicle_rentals vr
  left join vehicles v on v.id = vr.vehicle_id
 where vr.status = 'active'
   and coalesce(vr.current_monthly_rate, 0) <= 0
   and vr.start_date <= current_date
   and (vr.end_date is null or vr.end_date >= current_date - 31)
union all
-- Signed, approved applications whose person is not a current renter (lease never turned into a record)
select ra.id,
       trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
       coalesce(s.name, '?'),
       'application ' || ra.application_status::text,
       null::date,
       ra.approved_lease_end,
       'signed lease (' || coalesce(ra.approved_rate::text, '?') || ' ' || coalesce(ra.approved_rate_term::text, '') ||
       ') with no active rental record'
  from rental_applications ra
  join people p on p.id = ra.person_id
  left join spaces s on s.id = ra.approved_space_id
 where ra.application_status::text = 'approved'
   and ra.agreement_status::text = 'signed'
   and (ra.approved_lease_end is null or ra.approved_lease_end >= current_date - 31)
   and not exists (select 1 from public.current_renters c where c.person_id = ra.person_id)
   and not exists (select 1 from public.property_leases l where ra.person_id = any(l.person_ids))
   and not exists (select 1 from assignments a2 where a2.person_id = ra.person_id
                     and a2.status::text in ('active', 'prospect', 'pending_contract', 'contract_sent')
                     and a2.airbnb_uid is null);

revoke all on public.renter_gaps from anon, authenticated;
