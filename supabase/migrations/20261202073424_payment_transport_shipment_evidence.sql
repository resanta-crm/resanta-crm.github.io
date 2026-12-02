-- Evidence is kept beside the registry. Nothing here changes invoice status or carry-over.
create table crm_private.payment_transport_checks_v1 (
 id uuid primary key default gen_random_uuid(),
 payment_id uuid not null references public.payment_registry(id),
 shipment_day date not null,
 reference_key text not null,
 reference_label text not null,
 carrier text not null,
 shipment_byn numeric(14,2) not null check(shipment_byn>0),
 note text not null,
 actor_id uuid not null references public.users(id),
 request_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 unique(actor_id,request_id)
);
create index payment_transport_check_payment_v1 on crm_private.payment_transport_checks_v1(payment_id,created_at desc,id desc);
create index payment_transport_check_shipment_v1 on crm_private.payment_transport_checks_v1(shipment_day,reference_key,created_at desc,id desc);
alter table crm_private.payment_transport_checks_v1 enable row level security;
revoke all on crm_private.payment_transport_checks_v1 from public,anon,authenticated;

create function public.payment_transport_confirm_v1(
 p_payment uuid,p_shipment_day date,p_reference text,p_carrier text,p_shipment_byn numeric,p_note text,
 p_previous uuid,p_evidence_version uuid,p_request uuid
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 previous crm_private.payment_transport_checks_v1;
 evidence crm_private.payment_transport_checks_v1;
 saved crm_private.payment_transport_checks_v1;
 v_reference_label text:=regexp_replace(btrim(coalesce(p_reference,'')),'\s+',' ','g');
 v_reference_key text:=lower(v_reference_label);
 carrier_label text:=regexp_replace(btrim(coalesce(p_carrier,'')),'\s+',' ','g');
 note_text text:=btrim(coalesce(p_note,''));
begin
 if auth.uid() is null or not public.payment_registry_can_approve() then
  raise exception 'TRANSPORT_FORBIDDEN' using errcode='42501';
 end if;
 if p_request is null or p_shipment_day is null or p_shipment_day>timezone('Europe/Minsk',now())::date
  or length(v_reference_label) not between 3 and 160 or length(carrier_label) not between 2 and 160
  or p_shipment_byn is null or p_shipment_byn<=0 or p_shipment_byn>999999999
  or p_shipment_byn<>round(p_shipment_byn,2) or length(note_text)>1000 then
  raise exception 'TRANSPORT_FIELDS' using errcode='22023';
 end if;
 perform 1 from public.payment_registry p where p.id=p_payment and p.expense_type='transport'
  and upper(p.currency)='BYN' and p.amount>0 and p.status in ('submitted','approved','paid') for no key update;
 if not found then raise exception 'TRANSPORT_PAYMENT_SCOPE' using errcode='42501';end if;
 perform pg_advisory_xact_lock(hashtextextended('payment-transport:'||p_shipment_day||':'||v_reference_key,0));
 select * into saved from crm_private.payment_transport_checks_v1 c where c.actor_id=auth.uid() and c.request_id=p_request;
 if found then
  if (saved.payment_id,saved.shipment_day,saved.reference_key,saved.carrier,saved.shipment_byn,saved.note)
    is distinct from (p_payment,p_shipment_day,v_reference_key,carrier_label,p_shipment_byn,note_text) then
   raise exception 'TRANSPORT_CHANGED';
  end if;
  return jsonb_build_object('id',saved.id);
 end if;
 select * into previous from crm_private.payment_transport_checks_v1 c where c.payment_id=p_payment
  order by c.created_at desc,c.id desc limit 1;
 if previous.id is distinct from p_previous then raise exception 'TRANSPORT_CHANGED';end if;
 select * into evidence from crm_private.payment_transport_checks_v1 c
  where c.shipment_day=p_shipment_day and c.reference_key=v_reference_key
  order by c.created_at desc,c.id desc limit 1;
 if evidence.id is not null and (lower(evidence.carrier),evidence.shipment_byn) is distinct from (lower(carrier_label),p_shipment_byn)
  and (previous.shipment_day is distinct from p_shipment_day or previous.reference_key is distinct from v_reference_key
       or evidence.id is distinct from p_evidence_version or length(note_text)<5) then
  raise exception 'TRANSPORT_EVIDENCE_CONFLICT';
 end if;
 if previous.id is not null and length(note_text)<5 then raise exception 'TRANSPORT_NOTE_REQUIRED' using errcode='22023';end if;
 insert into crm_private.payment_transport_checks_v1
  (payment_id,shipment_day,reference_key,reference_label,carrier,shipment_byn,note,actor_id,request_id)
 values(p_payment,p_shipment_day,v_reference_key,v_reference_label,carrier_label,p_shipment_byn,note_text,auth.uid(),p_request)
 returning * into saved;
 return jsonb_build_object('id',saved.id);
end $$;

create function public.payment_transport_month_v1(p_month date,p_payments uuid[] default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.payment_registry_can_approve() then
  raise exception 'TRANSPORT_FORBIDDEN' using errcode='42501';
 end if;
 if p_month is null or extract(day from p_month)<>1 or coalesce(cardinality(p_payments),0)>500 then
  raise exception 'TRANSPORT_FIELDS' using errcode='22023';
 end if;
 with payments as materialized (
  select p.id,p.month,p.amount,p.status from public.payment_registry p
  where (p.month=p_month or p.id=any(p_payments)) and p.expense_type='transport' and upper(p.currency)='BYN'
    and p.amount>0 and p.status in ('submitted','approved','paid')
 ), links as materialized (
  select p.*,c.id previous,c.shipment_day,c.reference_key
  from payments p left join lateral (
   select e.id,e.shipment_day,e.reference_key from crm_private.payment_transport_checks_v1 e
   where e.payment_id=p.id order by e.created_at desc,e.id desc limit 1
  ) c on true
 ), proofs as materialized (
  select keys.shipment_day,keys.reference_key,e.id evidence_id,e.reference_label,e.carrier,e.shipment_byn,e.note,e.created_at,e.actor_id
  from (select distinct l.shipment_day,l.reference_key from links l where l.previous is not null) keys
  cross join lateral (
   select * from crm_private.payment_transport_checks_v1 e
   where e.shipment_day=keys.shipment_day and e.reference_key=keys.reference_key
   order by e.created_at desc,e.id desc limit 1
  ) e
 ), rows as materialized (
  select l.*,pr.evidence_id,pr.reference_label,pr.carrier,pr.shipment_byn,pr.note,pr.created_at confirmed_at,u.name confirmed_by
  from links l left join proofs pr using(shipment_day,reference_key) left join public.users u on u.id=pr.actor_id
 ), trips as (
  select shipment_day,reference_key,lower(carrier) carrier_key,max(carrier) carrier,sum(amount) amount,max(shipment_byn) shipment_byn
  from rows where month=p_month and status in ('approved','paid') and shipment_byn is not null
  group by shipment_day,reference_key,lower(carrier)
 ), carriers as (
  select max(carrier) carrier,sum(amount) amount,sum(shipment_byn) shipment_byn,count(*) trips
  from trips group by carrier_key
 )
 select jsonb_build_object('threshold',2.5,
   'rows',coalesce((select jsonb_agg(jsonb_build_object(
    'payment_id',id,'previous',previous,'evidence_id',evidence_id,'shipment_day',shipment_day,
    'reference',reference_label,'carrier',carrier,'shipment_byn',shipment_byn,'amount',amount,'note',note,
    'confirmed_at',confirmed_at,'confirmed_by',confirmed_by,
    'percent',round(amount*100/nullif(shipment_byn,0),4),'over_limit',amount*100>shipment_byn*2.5))
    from rows where id=any(p_payments)),'[]'::jsonb),
   'carriers',coalesce((select jsonb_agg(to_jsonb(c)||jsonb_build_object(
    'percent',round(c.amount*100/nullif(c.shipment_byn,0),4),'over_limit',c.amount*100>c.shipment_byn*2.5)
    order by c.amount desc,c.carrier) from carriers c),'[]'::jsonb),
   'unlinked', (select count(*) from rows where month=p_month and status in ('approved','paid') and shipment_byn is null))
 into result;
 return result;
end $$;

revoke all on function public.payment_transport_confirm_v1(uuid,date,text,text,numeric,text,uuid,uuid,uuid),
 public.payment_transport_month_v1(date,uuid[]) from public,anon;
grant execute on function public.payment_transport_confirm_v1(uuid,date,text,text,numeric,text,uuid,uuid,uuid),
 public.payment_transport_month_v1(date,uuid[]) to authenticated;
