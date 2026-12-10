-- Mail service rentals (e.g. a former tenant keeping a mailing address here)
-- get their own ledger category instead of 'other'.
alter table public.ledger drop constraint if exists ledger_category_check;
alter table public.ledger add constraint ledger_category_check check (category = any (array[
  'application_fee','rent','prorated_rent','security_deposit','move_in_deposit','reservation_deposit',
  'event_rental_fee','event_reservation_fee','event_reservation_deposit','event_cleaning_deposit',
  'refund','damage_deduction','late_fee','associate_payment','merchandise','processing_fee',
  'vehicle_rent','vehicle_deposit','mail_service','other']::text[]));
