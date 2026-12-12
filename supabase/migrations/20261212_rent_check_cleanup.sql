-- 2026-12-12 rent check cleanup (Rahul: none of the "not being checked" people live here any more,
-- except Rahul himself, who doesn't pay rent).
-- 1. Rahul's own Master Pasture Suite stay is free, so it is neither checked nor a gap.
update assignments set is_free = true where id = '7343769b-eff0-4806-97d3-f5ea7766f80d';
-- 2. Andrew Barrett returned the Sloop at the end of the rental (2026-11-16).
update vehicle_rentals set status = 'ended', ended_at = '2026-11-16T12:00:00-06:00'
 where id = 'bd564e10-67f6-4dc5-9584-e1d28018fd30' and status = 'active';
-- 3. Signed applications whose lease has ended, whose move-in was long ago, or who already
--    moved in and out (Sean McGoldrick, Ai Kordek, Matthew Wieschowski) are past tenants, not gaps.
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
   and ra.stay_ended_at is null
   -- lease still running, and signed recently: an old signed application is a past tenant, not a gap
   and (ra.approved_lease_end is null or ra.approved_lease_end >= current_date)
   and (ra.approved_move_in is null or ra.approved_move_in >= current_date - 60)
   -- moved in and out already (a finished stay from the move-in date on)
   and not exists (select 1 from assignments a3 where a3.person_id = ra.person_id
                     and a3.status::text = 'completed'
                     and a3.start_date >= coalesce(ra.approved_move_in, a3.start_date))
   and not exists (select 1 from public.current_renters c where c.person_id = ra.person_id)
   and not exists (select 1 from public.property_leases l where ra.person_id = any(l.person_ids))
   and not exists (select 1 from assignments a2 where a2.person_id = ra.person_id
                     and a2.status::text in ('active', 'prospect', 'pending_contract', 'contract_sent')
                     and a2.airbnb_uid is null);

revoke all on public.renter_gaps from anon, authenticated;
