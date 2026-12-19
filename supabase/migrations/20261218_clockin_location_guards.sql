-- Clock-in location guards + overdue check-out email (owner request 2026-12-18).
--
-- 1. No location, no check-in: a live clock-in (INSERT with clock_out IS NULL) must
--    carry clock_in_lat / clock_in_lng, on EVERY path (associate page, api function,
--    direct PostgREST). Manual entries are always inserted closed (clock_out set), so
--    the admin/associate manual-entry path (is_manual + manual_reason) is unaffected.
-- 2. Off-property flag: the clock-in point is compared to the property parcel
--    (parcels.boundary_geom) with a buffer. Outside → location_flag + distance are set
--    on the row (shown in staff/worktracking.html) and the time-clock-guards edge
--    function is called right away (pg_net, after commit) to email the associate.
-- 3. Overdue check-out: time-clock-guards also runs every 15 minutes and emails the
--    associate once per entry when an entry is still open 8 hours after clock_in.
--    No auto clock-out.
--
-- Each email is recorded on the entry (off_property_email_sent_at /
-- overdue_checkout_email_sent_at), so re-runs never re-send.

-- ── Columns ─────────────────────────────────────────────────────────────────
alter table public.time_entries
  add column if not exists clock_in_accuracy_m numeric(10,1),
  add column if not exists clock_in_remote boolean not null default false,
  add column if not exists clock_in_distance_m numeric(10,1),
  add column if not exists location_flag text,
  add column if not exists off_property_email_sent_at timestamptz,
  add column if not exists overdue_checkout_email_sent_at timestamptz;

alter table public.time_entries drop constraint if exists time_entries_location_flag_check;
alter table public.time_entries add constraint time_entries_location_flag_check
  check (location_flag is null or location_flag in ('off_property', 'remote', 'other_property'));

comment on column public.time_entries.clock_in_accuracy_m is
  'Browser-reported GPS accuracy (metres, 1 sigma) of the clock-in fix.';
comment on column public.time_entries.clock_in_remote is
  'Associate picked Workplace=Remote or Space=Virtual at clock-in. Off-property is then flagged ''remote'' and not emailed.';
comment on column public.time_entries.clock_in_distance_m is
  'Metres from the clock-in point to the property parcel boundary (0 = inside). Set by trg_time_entries_clock_in_location.';
comment on column public.time_entries.location_flag is
  'NULL = at the property (or not evaluated). off_property = outside the geofence (associate emailed); remote = outside but clocked in as Remote/Virtual; other_property = space belongs to a different property address.';
comment on column public.time_entries.off_property_email_sent_at is
  'When time-clock-guards emailed the associate about an off-property clock-in. Never sent twice.';
comment on column public.time_entries.overdue_checkout_email_sent_at is
  'When time-clock-guards emailed the associate that the entry was still open after 8 hours. Never sent twice.';

create index if not exists idx_time_entries_open_overdue_pending
  on public.time_entries (clock_in)
  where clock_out is null and overdue_checkout_email_sent_at is null;

-- ── Property geofence: the ONE place it is configured ─────────────────────────
-- Source: parcels row id=1 (160 Still Forest Dr, surveyed boundary_geom).
-- spaces has no parcel FK and there is one parcel, so every on-site space resolves
-- to it. Buffer: 50 m outside the boundary (absorbs normal phone GPS error at the
-- lot line; the parcel is roughly 120 m x 55 m).
-- NOTE: spaces.gps for "Playhouse" (30.0829,-97.4726) is ~5.6 km from the parcel and
-- is NOT used.
create or replace function public.time_clock_geofence()
returns table (parcel_id integer, buffer_m numeric)
language sql
immutable
as $$ select 1, 50::numeric $$;

comment on function public.time_clock_geofence() is
  'Clock-in geofence config: property parcel id + buffer in metres. Used by time_entries_clock_in_location().';

-- ── BEFORE INSERT: require location for live clock-ins, compute the flag ──────
create or replace function public.time_entries_clock_in_location()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_parcel_id integer;
  v_buffer numeric;
  v_boundary geometry;
  v_parcel_addr text;
  v_space_addr text;
  v_dist numeric;
begin
  -- Guard columns are computed here, never taken from the caller.
  new.clock_in_distance_m := null;
  new.location_flag := null;
  new.off_property_email_sent_at := null;
  new.overdue_checkout_email_sent_at := null;

  if new.clock_out is not null then
    return new;   -- manual / historical entry: no live location involved
  end if;

  if new.clock_in_lat is null or new.clock_in_lng is null
     or new.clock_in_lat not between -90 and 90
     or new.clock_in_lng not between -180 and 180
     or (new.clock_in_lat = 0 and new.clock_in_lng = 0) then
    raise exception 'location_required: turn on location for this site to clock in'
      using errcode = 'P0001';
  end if;

  select g.parcel_id, g.buffer_m into v_parcel_id, v_buffer from public.time_clock_geofence() g;
  select p.boundary_geom, p.address into v_boundary, v_parcel_addr
    from public.parcels p where p.id = v_parcel_id;
  if v_boundary is null then
    return new;   -- no geometry to compare against: leave unflagged
  end if;

  v_dist := round(ST_Distance(
    ST_SetSRID(ST_MakePoint(new.clock_in_lng, new.clock_in_lat), 4326)::geography,
    v_boundary::geography)::numeric, 1);
  new.clock_in_distance_m := v_dist;

  if v_dist <= v_buffer then
    return new;
  end if;

  -- A space at a different street address (e.g. Sharingwood, WA) is another property.
  if new.space_id is not null then
    select coalesce(s.address, ps.address) into v_space_addr
      from public.spaces s left join public.spaces ps on ps.id = s.parent_id
     where s.id = new.space_id;
    if v_space_addr is not null and v_parcel_addr is not null
       and v_space_addr not ilike v_parcel_addr || '%' then
      new.location_flag := 'other_property';
      return new;
    end if;
  end if;

  new.location_flag := case when new.clock_in_remote then 'remote' else 'off_property' end;
  return new;
end;
$$;

drop trigger if exists trg_time_entries_clock_in_location on public.time_entries;
create trigger trg_time_entries_clock_in_location
  before insert on public.time_entries
  for each row execute function public.time_entries_clock_in_location();

-- ── BEFORE UPDATE: guard columns are system-owned ────────────────────────────
-- Signed-in users (associates, admins in the browser) cannot change the clock-in
-- location, the flag, or the sent markers. The service role (edge functions) and
-- SQL run as postgres can.
create or replace function public.time_entries_protect_location_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') = 'service_role' or current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;
  new.clock_in_lat := old.clock_in_lat;
  new.clock_in_lng := old.clock_in_lng;
  new.clock_in_accuracy_m := old.clock_in_accuracy_m;
  new.clock_in_remote := old.clock_in_remote;
  new.clock_in_distance_m := old.clock_in_distance_m;
  new.location_flag := old.location_flag;
  new.off_property_email_sent_at := old.off_property_email_sent_at;
  new.overdue_checkout_email_sent_at := old.overdue_checkout_email_sent_at;
  return new;
end;
$$;

drop trigger if exists trg_time_entries_protect_location_guard on public.time_entries;
create trigger trg_time_entries_protect_location_guard
  before update on public.time_entries
  for each row execute function public.time_entries_protect_location_guard();

-- ── AFTER INSERT: email an off-property clock-in right away ───────────────────
-- pg_net queues the call and sends it after commit. Failure here never blocks the
-- clock-in; the 15-minute cron sweep below picks up anything missed.
create or replace function public.time_entries_notify_off_property()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.location_flag = 'off_property' and new.off_property_email_sent_at is null then
    begin
      perform public.cron_post(
        'https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/time-clock-guards',
        jsonb_build_object('time_entry_id', new.id));
    exception when others then
      raise warning 'time_entries_notify_off_property: % (cron sweep will retry)', sqlerrm;
    end;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_time_entries_notify_off_property on public.time_entries;
create trigger trg_time_entries_notify_off_property
  after insert on public.time_entries
  for each row execute function public.time_entries_notify_off_property();

-- ── Cron: every 15 minutes (overdue 8h check + off-property retry sweep) ──────
select cron.unschedule('time-clock-guards')
 where exists (select 1 from cron.job where jobname = 'time-clock-guards');

select cron.schedule(
  'time-clock-guards',
  '*/15 * * * *',
  $$select public.cron_post('https://aphrrfprbixmhissnjfn.supabase.co/functions/v1/time-clock-guards', '{}'::jsonb)$$
);
