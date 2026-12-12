-- Effective first of the month until superseded. Ending FSD requires a new zero row.
-- Store the complete vendor cost, never apply a second vendor tax to it.
create table if not exists public.vehicle_billing_terms (
  vehicle_rental_id uuid not null references public.vehicle_rentals(id),
  effective_month date not null check (extract(day from effective_month) = 1),
  fsd_amount numeric(10,2) not null check(fsd_amount >= 0 and fsd_amount < 10000),
  rental_tax_mode text not null default 'review'
    check(rental_tax_mode in ('review','included','separate','exempt')),
  rental_tax_amount numeric(10,2),
  evidence text not null check (length(trim(evidence))>0),
  created_at timestamptz not null default now(),
  primary key (vehicle_rental_id,effective_month),
  check (case when rental_tax_mode='separate'
    then rental_tax_amount is not null and rental_tax_amount > 0 and rental_tax_amount < 10000
    else rental_tax_amount is null end)
);
alter table public.vehicle_billing_terms enable row level security;
revoke all on public.vehicle_billing_terms from public,anon,authenticated;
grant select,insert,update on public.vehicle_billing_terms to service_role;
