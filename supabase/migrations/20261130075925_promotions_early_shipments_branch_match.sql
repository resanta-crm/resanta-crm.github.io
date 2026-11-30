
-- Take the latest daily 1C report per date. Early dispatch evidence is
-- separate from the official period used for settlement.
create or replace function public.crm_promotion_early_shipments_v1(p_id uuid)
returns jsonb
language plpgsql stable security invoker set search_path=''
as $$
declare
 promo public.promotions%rowtype;
 client_key text;
 skus text[];
 first_day date;
 last_day date;
 shipment_fact jsonb;
begin
 select * into promo from public.promotions p where p.id=p_id;
 if not found then return null; end if;
 if promo.status not in ('waiting_manager','approved','in_work','completed') or promo.start_date is null then
  return null;
 end if;

 first_day:=promo.start_date-14;
 last_day:=least(promo.start_date-1,(now() at time zone 'Europe/Minsk')::date);
 if first_day>last_day then return null; end if;

 -- The client's geographic region is independent of the 1C reporting branch.
 client_key:=public.crm_tasks_legal_key_v4(promo.client_id);
 if client_key is null or not exists (
  select 1 from public.crm_daily_sales_rows_v4 r where r.legal_key=client_key
 ) then
  return jsonb_build_object('from',first_day,'to',last_day,'issue','client_not_linked');
 end if;
 select array_agg(distinct trim(i.sku)) into skus
 from public.promotion_items i where i.promotion_id=promo.id and trim(i.sku)<>'';
 if skus is null then
  return jsonb_build_object('from',first_day,'to',last_day,'issue','sku_missing');
 end if;

 with
 runs as materialized (
  select distinct on (s.report_day) s.id,s.report_day
  from public.crm_daily_sales_runs_v4 s
  where s.branch='Витебск' and s.report_day between first_day and last_day
    and s.source_message_at<=now()
  order by s.report_day desc,s.source_message_at desc,s.id
 ),
 matching_rows as (
  select r.qty,r.revenue
  from runs s
  join public.crm_daily_sales_rows_v4 r on r.run_id=s.id
  where r.legal_key=client_key and r.sku=any(skus)
    -- A shipment in another promotion's official period belongs there.
    -- Otherwise the nearest approved start takes precedence.
    and not exists (
     select 1
     from public.promotion_items i
     join public.promotions other on other.id=i.promotion_id
     where other.id<>promo.id and trim(i.sku)=r.sku
       and other.status in ('waiting_manager','approved','in_work','completed')
       and other.end_date>=s.report_day
       and public.crm_tasks_legal_key_v4(other.client_id)=client_key
       and (other.start_date<=s.report_day or (other.start_date,other.id)<(promo.start_date,promo.id))
    )
 ),
 missing as (
  select first_day+n as report_day
  from generate_series(0,last_day-first_day) n
  where not exists (select 1 from runs s where s.report_day=first_day+n)
 )
 select jsonb_build_object(
  'from',first_day,'to',last_day,
  'through',(select max(report_day) from runs),
  'covered_days',(select count(*) from runs),
  'missing_days',coalesce((select jsonb_agg(report_day order by report_day) from missing),'[]'::jsonb),
  'complete',not exists(select 1 from missing),
  'sales',case when exists(select 1 from runs) then coalesce(sum(revenue),0) end,
  'qty',case when exists(select 1 from runs) then coalesce(sum(qty),0) end
 ) into shipment_fact from matching_rows;

 return shipment_fact;
end;
$$;
revoke all on function public.crm_promotion_early_shipments_v1(uuid) from public,anon,authenticated;
