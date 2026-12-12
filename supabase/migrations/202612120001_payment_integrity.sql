-- Only service-role edge functions can record or resolve receipts.
alter table public.ledger
  add column if not exists property_lease_id uuid references public.property_leases(id),
  add column if not exists payment_provider_ref text,
  add column if not exists payment_message_key text;
create unique index if not exists ledger_provider_receipt on public.ledger(payment_method, payment_provider_ref)
  where payment_provider_ref is not null;
create unique index if not exists ledger_message_receipt on public.ledger(payment_message_key)
  where payment_message_key is not null;
create unique index if not exists deposit_confirmation_message_once on public.deposit_payment_confirmations(inbound_email_id)
  where inbound_email_id is not null;
create unique index if not exists deposit_confirmation_provider_once on public.deposit_payment_confirmations(payment_method,confirmation_number)
  where nullif(confirmation_number,'') is not null;
create table if not exists public.payment_email_reviews (
  inbound_email_id uuid primary key references public.inbound_emails(id),
  ledger_id uuid references public.ledger(id),
  reason text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
alter table public.payment_email_reviews enable row level security;
revoke all on public.payment_email_reviews from public, anon, authenticated;
grant select, insert, update on public.payment_email_reviews to service_role;

create or replace function public.record_email_payment(
  p_email uuid, p_provider text, p_reference text, p_row jsonb, p_review text
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  r ledger;
  old ledger;
  msg text;
  ref text := nullif(trim(p_reference), '');
  review text := nullif(trim(p_review), '');
begin
  select coalesce(nullif(resend_email_id,''),id::text) into strict msg from inbound_emails where id=p_email;
  select * into r from jsonb_populate_record(null::ledger, p_row);
  if r.direction is distinct from 'income' or r.status is distinct from 'pending'
     or r.amount is null or r.amount <= 0 or r.amount::text='NaN'
     or r.payment_method is distinct from p_provider or r.transaction_date is null
     or num_nonnulls(r.assignment_id,r.property_lease_id,r.vehicle_rental_id)>1 then
    raise exception 'Invalid pending receipt';
  end if;
  -- Serialize repeats across distinct webhook deliveries, including a later forward.
  perform pg_advisory_xact_lock(hashtextextended('message:'||msg,0));
  perform pg_advisory_xact_lock(hashtextextended('receipt:'||p_provider||':'||r.amount::text,0));
  select * into old from ledger
    where payment_message_key=msg or (payment_method=p_provider and (
      payment_provider_ref=ref or (p_provider='paypal' and paypal_transaction_id=ref)
      or (ref is not null and notes=case p_provider when 'venmo' then 'Venmo receipt: '||ref
          when 'cashapp' then 'Cash App receipt: '||ref when 'coinbase' then 'Coinbase txn: '||ref
          when 'zelle' then 'Zelle conf: '||ref end)
    )) limit 1;
  if found then
    if old.amount is distinct from r.amount or old.payment_method is distinct from p_provider
       or (ref is not null and old.payment_provider_ref is not null and old.payment_provider_ref <> ref) then
      raise exception 'Conflicting receipt details';
    end if;
    return jsonb_build_object('id',old.id,'duplicate',true);
  end if;
  if exists(select 1 from deposit_payment_confirmations d
      where (d.inbound_email_id=p_email or (d.payment_method::text=p_provider and d.confirmation_number=ref))
        and d.status in ('pending','confirmed')) then
    raise exception 'Deposit already under review or confirmed';
  end if;
  -- No stable reference on one side. Never silently merge two legitimate equal amounts.
  if exists(select 1 from ledger l
    where l.direction='income' and l.payment_method=p_provider and l.amount=r.amount
      and (ref is null or l.payment_provider_ref is null)
      and l.transaction_date between r.transaction_date-7 and r.transaction_date+7
      and (l.person_id=r.person_id or lower(l.person_name)=lower(r.person_name))
      and l.status in ('pending','completed') and not coalesce(l.is_test,false)) then
    raise exception 'Possible duplicate receipt needs review';
  end if;
  insert into ledger(direction,category,amount,payment_method,transaction_date,period_start,period_end,
    person_id,person_name,assignment_id,vehicle_rental_id,property_lease_id,status,description,notes,
    recorded_by,is_test,paypal_transaction_id,payment_provider_ref,payment_message_key)
  values ('income',r.category,r.amount,p_provider,r.transaction_date,r.period_start,r.period_end,
    r.person_id,r.person_name,r.assignment_id,r.vehicle_rental_id,r.property_lease_id,'pending',
    r.description,r.notes,r.recorded_by,false,case when p_provider='paypal' then ref end,ref,msg)
  returning id into r.id;
  if review is not null then
    insert into payment_email_reviews(inbound_email_id,ledger_id,reason) values(p_email,r.id,review)
      on conflict (inbound_email_id) do update set reason=excluded.reason,ledger_id=excluded.ledger_id,resolved_at=null;
  else
    update payment_email_reviews set ledger_id=r.id,resolved_at=now() where inbound_email_id=p_email and ledger_id is null;
  end if;
  return jsonb_build_object('id',r.id,'duplicate',false);
end;
$$;
revoke all on function public.record_email_payment(uuid,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.record_email_payment(uuid,text,text,jsonb,text) to service_role;

-- The same transaction owns the claim, payment, ledger, disposition and audit trail.
-- No pending record can be stranded in "processing" if a later write fails.
alter table public.payment_processing_log add column if not exists intake_key text;
create unique index if not exists payment_intake_once on public.payment_processing_log(intake_key)
  where intake_key is not null;

create or replace function public.apply_rental_payment(
  p_action text, p_input jsonb, p_person uuid, p_assignment uuid, p_actor text, p_save_mapping boolean
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  receipt pending_payments;
  attempt payment_processing_log;
  request_key text;
  lease assignments;
  payer text;
  paid date;
  method text;
  category_name text := 'rent';
  first_day date;
  last_day date;
  span_days int;
  payment uuid;
  memo text;
  mapping boolean := false;
  normalized text;
begin
  if p_action='submit' then
    select * into receipt from jsonb_populate_record(null::pending_payments,p_input);
    if nullif(trim(receipt.sender_name),'') is null or nullif(trim(receipt.raw_payment_string),'') is null then
      raise exception 'Missing payment data';
    end if;
    -- Exact normalized retries share one result. An explicit statement reference
    -- lets staff distinguish otherwise identical receipts.
    request_key := encode(sha256(convert_to(
      coalesce('id:'||nullif(trim(p_input->>'receipt_id'),''),'raw:'||
        lower(regexp_replace(trim(receipt.raw_payment_string),'[[:space:]]+',' ','g'))),
      'UTF8')),'hex');
    perform pg_advisory_xact_lock(hashtextextended(request_key,0));
    select * into attempt from payment_processing_log l where l.intake_key=request_key;
    if found then
      if receipt.parsed_amount is distinct from attempt.parsed_amount or
          receipt.parsed_date is distinct from attempt.parsed_date then
        raise exception 'Receipt ID already used with different data';
      end if;
      return jsonb_build_object('success',attempt.status='success','duplicate',true,
        'payment_id',attempt.payment_id,'requires_review',attempt.status='pending_review',
        'pending_id',(select id from pending_payments where processing_log_id=attempt.id limit 1),
        'person_id',attempt.matched_person_id,'status',attempt.status);
    end if;
    insert into payment_processing_log(raw_payment_string,sender_name,parsed_amount,parsed_date,
      parsed_method,matched_person_id,matched_assignment_id,match_method,gemini_response,status,intake_key)
    values(receipt.raw_payment_string,receipt.sender_name,receipt.parsed_amount,receipt.parsed_date,
      receipt.parsed_method,p_person,p_assignment,p_input->>'match_method',p_input->'gemini_response',
      'pending_review',request_key) returning id into receipt.processing_log_id;
  elsif p_action in ('ignore','match') then
    select * into receipt from pending_payments where id=(p_input->>'pending_id')::uuid for update;
    if not found then return jsonb_build_object('success',false,'error','Pending payment not found','code',404); end if;
    if receipt.resolved_at is not null then
      return jsonb_build_object('success',false,'error','Already resolved','code',409,'resolution',receipt.resolution);
    end if;
    if p_action='ignore' then
      update pending_payments set resolved_at=now(),resolved_by=p_actor,resolution='ignored' where id=receipt.id;
      update payment_processing_log set status='ignored' where id=receipt.processing_log_id;
      return jsonb_build_object('success',true,'action','ignored');
    end if;
  else
    raise exception 'Invalid payment action';
  end if;
  if receipt.parsed_amount is null or receipt.parsed_amount<=0 or receipt.parsed_amount::text='NaN'
      or receipt.raw_payment_string ~* '\m(debit|withdrawal)\M' then
    raise exception 'Expected a positive incoming receipt';
  end if;
  paid := coalesce(receipt.parsed_date,(now() at time zone 'America/Chicago')::date);
  method := case lower(receipt.parsed_method)
    when 'ach' then 'bank_ach' when 'bank_ach' then 'bank_ach' when 'coinbase' then 'coinbase'
    when 'cashapp' then 'cashapp' when 'zelle' then 'zelle' when 'paypal' then 'paypal'
    when 'venmo' then 'venmo' when 'cash' then 'cash' when 'stripe' then 'stripe'
    when 'check' then 'check' else 'other' end;

  if p_action='submit' and (p_person is null or p_assignment is null or exists(
    select 1 from ledger l where l.direction='income' and l.payment_method=method
      and l.amount=receipt.parsed_amount and l.person_id=p_person and l.transaction_date=paid
      and l.status in ('pending','completed') and not coalesce(l.is_test,false)
  )) then
    insert into pending_payments(raw_payment_string,sender_name,parsed_amount,parsed_date,
      parsed_method,gemini_suggestions,processing_log_id)
    values(receipt.raw_payment_string,receipt.sender_name,receipt.parsed_amount,paid,
      receipt.parsed_method,receipt.gemini_suggestions,receipt.processing_log_id)
    returning id into receipt.id;
    return jsonb_build_object('success',false,'requires_review',true,'pending_id',receipt.id);
  end if;

  select * into lease from assignments where id=p_assignment and person_id=p_person for share;
  if not found then
    raise exception 'Assignment does not belong to selected person' using errcode='22023';
  end if;
  select trim(concat_ws(' ',first_name,last_name)) into strict payer from people where id=p_person;
  if receipt.raw_payment_string ~* '\m(deposit|security)\M' then
    category_name := case when receipt.raw_payment_string ~* 'move' then 'move_in_deposit' else 'security_deposit' end;
  elsif receipt.parsed_amount=lease.deposit_amount and abs(paid-lease.start_date)<=7 then
    category_name := 'security_deposit';
  elsif paid>=lease.start_date and (lease.end_date is null or paid<=lease.end_date) then
    if coalesce(lease.rate_term::text,'monthly')='monthly' then
      first_day := greatest(lease.start_date,date_trunc('month',paid)::date);
      last_day := least(lease.end_date,(date_trunc('month',paid)+interval '1 month -1 day')::date);
    elsif lease.rate_term::text in ('weekly','biweekly') then
      span_days := case lease.rate_term::text when 'weekly' then 7 else 14 end;
      first_day := paid-(paid-lease.start_date)%span_days;
      last_day := least(lease.end_date,first_day+span_days-1);
    end if;
  end if;
  memo := case when p_action='match' then 'Manually matched by '||p_actor
    else 'Recorded via '||coalesce(p_input->>'source','record-payment')||' by '||p_actor end;
  insert into payments(assignment_id,type,amount_received,received_date,payment_method,sender_name,status,notes)
    values(p_assignment,(case when category_name='rent' then 'rent' else 'deposit' end)::payment_type,
      receipt.parsed_amount,paid,(case when method in ('bank_ach','coinbase','cashapp') then 'other' else method end)::payment_method_type,
      receipt.sender_name,'paid',memo) returning id into payment;
  insert into ledger(direction,category,amount,payment_method,transaction_date,period_start,period_end,
    person_id,person_name,assignment_id,source_payment_id,status,description,notes,recorded_by,is_test)
    values('income',category_name,receipt.parsed_amount,method,paid,first_day,last_day,
      p_person,payer,p_assignment,payment,'completed',category_name||' from '||receipt.sender_name,memo,
      case when p_action='match' then 'system:resolve-payment' else 'system:record-payment' end,false);
  if p_action='match' then
    update pending_payments set resolved_at=now(),resolved_by=p_actor,resolution='matched' where id=receipt.id;
    normalized := p_input->>'normalized_name';
    if p_save_mapping and nullif(normalized,'') is not null then
      insert into payment_sender_mappings(sender_name,sender_name_normalized,person_id,confidence_score,match_source)
      values(receipt.sender_name,normalized,p_person,1,'manual')
      on conflict(sender_name_normalized) do update set person_id=excluded.person_id,match_source='manual',
        confidence_score=1,updated_at=now();
      mapping := true;
    end if;
  end if;
  update payment_processing_log set status='success',payment_id=payment,matched_person_id=p_person,
    matched_assignment_id=p_assignment where id=receipt.processing_log_id;
  return jsonb_build_object('success',true,'payment_id',payment,'mapping_saved',mapping,'date',paid);
end;
$$;
revoke all on function public.apply_rental_payment(text,jsonb,uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.apply_rental_payment(text,jsonb,uuid,uuid,text,boolean) to service_role;
