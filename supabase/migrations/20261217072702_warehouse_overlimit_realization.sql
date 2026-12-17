-- Financial overlimit under the branch stock requirements.
-- Keep physical SKU planning and the financial cost of sales separate.
create table public.warehouse_overlimit_sources_v1 (
  id bigint generated always as identity primary key,
  report_month date not null check (extract(day from report_month)=1),
  report_through date not null check (report_through>=report_month and report_through<(report_month+interval '1 month')),
  currency text not null check (currency in ('BYN','RUB')),
  kind text not null check (kind in ('opening','realization')),
  amount numeric(18,2) not null,
  quantity numeric,
  source_file text not null,
  source_at timestamptz not null,
  source_id text not null,
  basis text not null check (basis in ('local_1c','co_rub')),
  note text,
  imported_at timestamptz not null default now(),
  unique(report_month,currency,kind,source_id),
  check (kind <> 'opening' or amount>=0),
  check ((currency='BYN' and basis='local_1c') or (currency='RUB' and basis='co_rub'))
);
create index on public.warehouse_overlimit_sources_v1(report_month,currency,kind,report_through desc,source_at desc,id desc);
alter table public.warehouse_overlimit_sources_v1 enable row level security;
revoke all on public.warehouse_overlimit_sources_v1 from public,anon,authenticated;
grant select,insert on public.warehouse_overlimit_sources_v1 to service_role;
grant usage,select on sequence public.warehouse_overlimit_sources_v1_id_seq to service_role;

create table public.warehouse_overlimit_co_v1 (
  id bigint generated always as identity primary key,
  report_month date not null check (extract(day from report_month)=1),
  opening_raw_rub numeric(18,2) not null check (opening_raw_rub>=0),
  opening_deduction_rub numeric(18,2) not null check (opening_deduction_rub>=0 and opening_deduction_rub<=opening_raw_rub),
  opening_qty numeric,
  realization_cost_rub numeric(18,2) not null,
  realization_qty numeric,
  norm_factor numeric not null check (norm_factor>0),
  assessed_rub numeric(18,2) not null,
  source_file text not null,
  deduction_note text,
  recorded_by text not null,
  recorded_at timestamptz not null default now()
);
create index on public.warehouse_overlimit_co_v1(report_month,id desc);
alter table public.warehouse_overlimit_co_v1 enable row level security;
revoke all on public.warehouse_overlimit_co_v1 from public,anon,authenticated;
grant select,insert on public.warehouse_overlimit_co_v1 to service_role;
grant usage,select on sequence public.warehouse_overlimit_co_v1_id_seq to service_role;

-- As-of-period dates and source currency are part of the evidence.
create function public.warehouse_overlimit_calculate_v1(p_month date) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  month_start date:=date_trunc('month',p_month)::date;
  month_end date:=(date_trunc('month',p_month)+interval '1 month - 1 day')::date;
  today date:=(now() at time zone 'Europe/Minsk')::date;
  norm numeric:=public.warehouse_norm_factor(month_start);
  rate numeric:=0.01;
  byn_open public.warehouse_cost_import_log%rowtype;
  byn_sales public.warehouse_overlimit_sources_v1%rowtype;
  rub_open public.warehouse_overlimit_sources_v1%rowtype;
  rub_sales public.warehouse_overlimit_sources_v1%rowtype;
  co public.warehouse_overlimit_co_v1%rowtype;
  byn_excess numeric; rub_excess numeric;
  byn_forecast numeric; rub_forecast numeric;
  byn_penalty numeric; rub_penalty numeric;
  co_expected numeric;
  rub_complete boolean:=false;
  reconciled boolean:=false;
  co_json jsonb;
begin
  if month_start is null then return '{}'::jsonb; end if;
  select * into byn_open from public.warehouse_cost_import_log
  where report_month=month_start order by report_date desc,imported_at desc limit 1;
  select * into byn_sales from public.warehouse_overlimit_sources_v1
  where report_month=month_start and currency='BYN' and kind='realization' and report_through<=today
  order by report_through desc,source_at desc,id desc limit 1;
  select * into rub_open from public.warehouse_overlimit_sources_v1
  where report_month=month_start and currency='RUB' and kind='opening' and report_through<=today
  order by report_through desc,source_at desc,id desc limit 1;
  select * into rub_sales from public.warehouse_overlimit_sources_v1
  where report_month=month_start and currency='RUB' and kind='realization' and report_through<=today
  order by report_through desc,source_at desc,id desc limit 1;
  select * into co from public.warehouse_overlimit_co_v1
  where report_month=month_start order by id desc limit 1;

  if byn_open.opening_cost_byn is not null and byn_sales.amount is not null then
    byn_excess:=greatest(0,byn_open.opening_cost_byn-byn_sales.amount*norm);
    byn_penalty:=round(byn_excess*rate,2);
    if byn_sales.report_through=month_end or today<=month_end then
      byn_forecast:=greatest(0,byn_open.opening_cost_byn-byn_sales.amount*(month_end-month_start+1)/(byn_sales.report_through-month_start+1)*norm);
    end if;
  end if;
  if rub_open.amount is not null and rub_sales.amount is not null then
    rub_excess:=greatest(0,rub_open.amount-rub_sales.amount*norm);
    rub_penalty:=round(rub_excess*rate,2);
    if rub_sales.report_through=month_end or today<=month_end then
      rub_forecast:=greatest(0,rub_open.amount-rub_sales.amount*(month_end-month_start+1)/(rub_sales.report_through-month_start+1)*norm);
    end if;
    rub_complete:=rub_sales.report_through=month_end and rub_open.report_through=month_end and today>month_end;
  end if;
  if co.id is not null then
    co_expected:=round(greatest(0,co.opening_raw_rub-co.opening_deduction_rub-co.realization_cost_rub*co.norm_factor)*rate,2);
    reconciled:=rub_complete
      and abs(rub_open.amount-(co.opening_raw_rub-co.opening_deduction_rub))<=0.5
      and abs(rub_sales.amount-co.realization_cost_rub)<=0.5
      and co.norm_factor=norm
      and abs(co.assessed_rub-co_expected)<=0.01
      and abs(rub_penalty-co.assessed_rub)<=0.01
      and (co.opening_deduction_rub=0 or nullif(btrim(co.deduction_note),'') is not null);
    co_json:=jsonb_build_object('opening_raw_rub',co.opening_raw_rub,'deduction_rub',co.opening_deduction_rub,
      'opening_rub',co.opening_raw_rub-co.opening_deduction_rub,'opening_qty',co.opening_qty,
      'realization_cost_rub',co.realization_cost_rub,'realization_qty',co.realization_qty,'norm_factor',co.norm_factor,
      'penalty_rub',co.assessed_rub,'recalculated_penalty_rub',co_expected,'arithmetic_ok',abs(co.assessed_rub-co_expected)<=0.01,'norm_matches',co.norm_factor=norm,
      'source_file',co.source_file,'deduction_note',co.deduction_note,'recorded_at',co.recorded_at,
      'opening_gap_rub',co.opening_raw_rub-co.opening_deduction_rub-rub_open.amount,
      'sales_gap_rub',co.realization_cost_rub-rub_sales.amount,'penalty_gap_rub',co.assessed_rub-rub_penalty);
  end if;
  return jsonb_build_object('month',month_start,'norm_factor',norm,'rate',rate,
    'calendar_closed',today>month_end,
    'byn_opening',byn_open.opening_cost_byn,'byn_opening_qty',byn_open.opening_qty,
    'byn_opening_source',byn_open.source_file,'byn_opening_date',byn_open.report_date,
    'byn_realization',byn_sales.amount,'byn_realization_qty',byn_sales.quantity,
    'byn_realization_source',byn_sales.source_file,'byn_realization_note',byn_sales.note,'byn_through',byn_sales.report_through,
    'byn_excess',byn_excess,'byn_penalty',byn_penalty,'byn_forecast_excess',byn_forecast,'byn_forecast_penalty',round(byn_forecast*rate,2),
    'rub_opening',rub_open.amount,'rub_opening_qty',rub_open.quantity,'rub_opening_source',rub_open.source_file,
    'rub_realization',rub_sales.amount,'rub_realization_qty',rub_sales.quantity,'rub_realization_source',rub_sales.source_file,
    'rub_through',rub_sales.report_through,'rub_excess',rub_excess,'rub_penalty',rub_penalty,
    'rub_forecast_excess',rub_forecast,'rub_forecast_penalty',round(rub_forecast*rate,2),
    'co',co_json,'reconciled',coalesce(reconciled,false),
    'status',case when reconciled then 'reconciled' when rub_complete and co.id is not null then 'discrepancy'
      when rub_excess is not null then 'rub_pending' when byn_excess is not null then 'byn_preliminary' else 'missing_realization' end);
end $$;
revoke all on function public.warehouse_overlimit_calculate_v1(date) from public,anon,authenticated;

create function public.warehouse_overlimit_dashboard_fields_v1(p_month date) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object(
    'overlimit_financial',f,
    'current_overlimit_byn',f->'byn_excess','current_penalty_byn',f->'byn_penalty',
    'current_overlimit_rub',f->'rub_excess','current_penalty_rub',f->'rub_penalty',
    'forecast_overlimit_byn',f->'byn_forecast_excess','forecast_penalty_byn',f->'byn_forecast_penalty',
    'forecast_overlimit_rub',f->'rub_forecast_excess','forecast_penalty_rub',f->'rub_forecast_penalty',
    'report_month_open',not coalesce((f->>'calendar_closed')::boolean,false)
  ) from (select public.warehouse_overlimit_calculate_v1(p_month) f) calculated
$$;
revoke all on function public.warehouse_overlimit_dashboard_fields_v1(date) from public,anon,authenticated;

create function public.warehouse_overlimit_record_co_v1(
  p_month date,p_opening_raw numeric,p_deduction numeric,p_opening_qty numeric,
  p_realization_cost numeric,p_realization_qty numeric,p_norm numeric,p_assessed numeric,
  p_source text,p_deduction_note text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare saved_id bigint;
begin
  if not public.warehouse_is_boss() or lower(public.warehouse_actor_email()) is distinct from 'payushin_ar@resanta.ru'
  then raise exception 'Загрузка отчёта ЦО доступна директору филиала' using errcode='42501'; end if;
  if p_month is null or extract(day from p_month)<>1 or p_month>=date_trunc('month',(now() at time zone 'Europe/Minsk'))::date
    or p_source is null or length(btrim(p_source)) not between 1 and 250
    or p_assessed is null or p_norm is null or p_norm<=0
    or p_opening_raw is null or p_deduction is null or p_realization_cost is null
  then raise exception 'Проверьте месяц, суммы и источник отчёта ЦО'; end if;
  -- Retry of an identical upload is a read of the existing revision.
  perform pg_advisory_xact_lock(hashtext('warehouse-co:'||p_month));
  select id into saved_id from public.warehouse_overlimit_co_v1
  where report_month=p_month and opening_raw_rub=p_opening_raw and opening_deduction_rub=p_deduction
   and opening_qty is not distinct from p_opening_qty and realization_cost_rub=p_realization_cost
   and realization_qty is not distinct from p_realization_qty and norm_factor=p_norm and assessed_rub=p_assessed
   and source_file=p_source and deduction_note is not distinct from nullif(btrim(p_deduction_note),'')
  order by id desc limit 1;
  if saved_id is null then
    insert into public.warehouse_overlimit_co_v1(report_month,opening_raw_rub,opening_deduction_rub,opening_qty,
      realization_cost_rub,realization_qty,norm_factor,assessed_rub,source_file,deduction_note,recorded_by)
    values(p_month,p_opening_raw,p_deduction,p_opening_qty,p_realization_cost,p_realization_qty,p_norm,p_assessed,p_source,
      nullif(btrim(p_deduction_note),''),public.warehouse_actor_email()) returning id into saved_id;
  end if;
  return public.warehouse_overlimit_calculate_v1(p_month);
end $$;
revoke all on function public.warehouse_overlimit_record_co_v1(date,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text) from public,anon;
grant execute on function public.warehouse_overlimit_record_co_v1(date,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,text) to authenticated;

-- November evidence supplied by the director for the investigation.
insert into public.warehouse_overlimit_sources_v1(report_month,report_through,currency,kind,amount,quantity,source_file,source_at,source_id,basis,note)
values('2026-11-01','2026-11-30','BYN','realization',1055796.19,9864,'Ноябрь Витебск.xlsx',now(),'director-nov-2026-gross-profit','local_1c','Контрольный отчёт валовой прибыли: исключены баллы за скидку и лояльность; состав продаж требуется сверить с ЦО.');
insert into public.warehouse_overlimit_co_v1(report_month,opening_raw_rub,opening_deduction_rub,opening_qty,realization_cost_rub,realization_qty,norm_factor,assessed_rub,source_file,deduction_note,recorded_by)
values('2026-11-01',57247972,3698850,40586,34705185,10135,1.25,101676.41,'11.26_Анализ + Казахстан.xls · Sheet1, строка 80',null,'payushin_ar@resanta.ru');

CREATE OR REPLACE FUNCTION public.warehouse_auditor_get_dashboard_v1(p_month date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_month date; v_date date; v_norm numeric; v_byn_usd numeric; v_rub_usd numeric; v_rate numeric; v_rub_per_byn numeric;
  v_open numeric:=0; v_exp numeric:=0; v_close numeric:=0; v_in numeric:=0; v_rows int:=0; v_elapsed int:=1; v_days int:=30; v_is_open boolean:=false;
  v_forecast_exp numeric:=0; v_over numeric:=0; v_over_f numeric:=0; v_headroom numeric:=0;
  v_zero int:=0; v_need int:=0; v_orderable int:=0; v_excess int:=0; v_chekhov_date date; v_stock_date date;
  v_order_byn numeric:=0; v_returnable_byn numeric:=0; v_group900_byn numeric:=0; v_cycle int:=14;
  v_false_fallback int:=0; v_order_units numeric:=0; v_result jsonb;
begin
  if not public.crm_warehouse_auditor_v1() then raise exception 'Нет доступа' using errcode='42501'; end if;
  if p_month is null then
    select report_month,report_date,row_count,opening_cost_byn,expense_cost_byn,closing_cost_byn,receipt_cost_byn
      into v_month,v_date,v_rows,v_open,v_exp,v_close,v_in
      from public.warehouse_cost_import_log order by report_date desc, imported_at desc limit 1;
  else
    select report_month,report_date,row_count,opening_cost_byn,expense_cost_byn,closing_cost_byn,receipt_cost_byn
      into v_month,v_date,v_rows,v_open,v_exp,v_close,v_in
      from public.warehouse_cost_import_log
      where report_month=date_trunc('month',p_month)::date
      order by report_date desc, imported_at desc limit 1;
  end if;
  select byn_per_usd,rub_per_usd,overlimit_rate,coalesce(order_cycle_days,14)
    into v_byn_usd,v_rub_usd,v_rate,v_cycle
    from public.warehouse_control_settings where id=1;
  v_cycle:=14;
  v_rub_per_byn:=v_rub_usd/v_byn_usd;
  if v_month is null then
    return jsonb_build_object('version','v4','has_data',false,'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'order_cycle_days',v_cycle);
  end if;
  v_norm:=public.warehouse_norm_factor(v_month);
  v_days:=extract(day from (date_trunc('month',v_month)+interval '1 month - 1 day'))::int;
  v_is_open := date_trunc('month',v_date)::date = date_trunc('month',v_month)::date;
  v_elapsed:=case when v_is_open then greatest(1,least(extract(day from v_date)::int,v_days)) else v_days end;
  v_forecast_exp:=case when v_is_open and v_elapsed<v_days then v_exp/v_elapsed*v_days else v_exp end;
  v_over:=greatest(0,v_open-v_exp*v_norm);
  v_over_f:=greatest(0,v_open-v_forecast_exp*v_norm);
  v_headroom:=greatest(0,v_forecast_exp*v_norm-v_close);
  select max(report_date) into v_stock_date from public.stock_balances where warehouse='Витебск' and report_date<=v_date;
  select max(snapshot_date) into v_chekhov_date from public.triovist_chekhov_stock where snapshot_date<=v_date;

  with hist_month as (
    select ph.sku, date_trunc('month',ph.month)::date m, greatest(0,sum(coalesce(ph.qty,0)))::numeric month_qty
    from public.purchase_history ph
    where ph.sku is not null and ph.month>=v_month-interval '1 year' and ph.month<v_month
    group by ph.sku,date_trunc('month',ph.month)::date
  ), hist as (
    select sku,
      coalesce(sum(month_qty) filter(where m>=v_month-interval '3 months' and m<v_month),0)/3.0 avg3_qty,
      coalesce(sum(month_qty) filter(where m=v_month-interval '1 year'),0) ly_qty
    from hist_month group by sku
  ), base0 as (
    select s.*,coalesce(h.avg3_qty,0) avg3_qty,coalesce(h.ly_qty,0) ly_qty,
      greatest(coalesce(s.expense_qty,0),0)::numeric current_positive_qty,
      c.qty_total chekhov_qty,c.box_qty,
      case when v_stock_date is null then greatest(0,coalesce(s.closing_qty,0)) when sb.sku is null then null else greatest(0,coalesce(sb.qty_avail,0)) end vitebsk_avail,
      (v_stock_date is not null and sb.sku is null) missing_in_stock_snapshot
    from public.warehouse_cost_snapshots s
    left join hist h on h.sku=s.sku
    left join public.triovist_chekhov_stock c on c.sku=s.sku and c.snapshot_date=v_chekhov_date
    left join public.stock_balances sb on sb.sku=s.sku and sb.warehouse='Витебск' and sb.report_date=v_stock_date
    where s.report_month=v_month
  ), base as (
    select b0.*,
      greatest(avg3_qty,ly_qty,0) hist_base_qty,
      case when v_is_open then current_positive_qty/v_elapsed*v_days else current_positive_qty end current_pace_qty
    from base0 b0
  ), demand as (
    select b.*,
      case
        when not v_is_open then greatest(current_positive_qty,hist_base_qty)
        when v_elapsed<=7 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.25)))
        when v_elapsed<=14 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.50)))
        else greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*2.00)))
      end monthly_forecast_qty
    from base b
  ), calc as (
    select d.*,
      ceil(monthly_forecast_qty/v_days*v_cycle) order_target_qty,
      ceil(monthly_forecast_qty*v_norm) norm_target_qty,
      greatest(0,ceil(monthly_forecast_qty/v_days*v_cycle)-vitebsk_avail) need_qty,
      greatest(0,vitebsk_avail-ceil(monthly_forecast_qty*v_norm)) excess_qty,
      case when monthly_forecast_qty>0 then vitebsk_avail/(monthly_forecast_qty/v_days) else null end days_cover
    from demand d
  ), final as (
    select c.*,
      case when c.need_qty<=0 or coalesce(c.chekhov_qty,0)<=0 then 0
           when coalesce(c.box_qty,0)>0 then least(floor(c.chekhov_qty/c.box_qty)*c.box_qty,ceil(c.need_qty/c.box_qty)*c.box_qty)
           else least(c.need_qty,c.chekhov_qty) end recommended_order_qty
    from calc c
  )
  select
    count(*) filter(where vitebsk_avail<=0 and monthly_forecast_qty>0),
    count(*) filter(where need_qty>0),
    count(*) filter(where recommended_order_qty>0),
    count(*) filter(where excess_qty>0),
    coalesce(sum(recommended_order_qty*unit_cost_byn),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku not like '900/%'),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku like '900/%'),0),
    count(*) filter(where missing_in_stock_snapshot and coalesce(closing_qty,0)>0),
    coalesce(sum(recommended_order_qty),0)
  into v_zero,v_need,v_orderable,v_excess,v_order_byn,v_returnable_byn,v_group900_byn,v_false_fallback,v_order_units
  from final;

  v_result := jsonb_build_object(
    'version','v4','has_data',true,'report_month',v_month,'report_date',v_date,'rows',v_rows,'norm_factor',v_norm,
    'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'fx_formula','BYN / BYN_USD * RUB_USD',
    'order_cycle_days',v_cycle,'order_logic','stable demand forecast × 14 days','forecast_model','closed month uses actual; open month uses 3m/LY baseline with capped current pace',
    'report_month_open',v_is_open,'forecast_elapsed_days',v_elapsed,'physical_stock_source','latest Vitebsk stock snapshot; absent SKU = 0',
    'opening_cost_byn',v_open,'expense_cost_byn',v_exp,'closing_cost_byn',v_close,'receipt_cost_byn',v_in,
    'opening_cost_rub',v_open*v_rub_per_byn,'expense_cost_rub',v_exp*v_rub_per_byn,'closing_cost_rub',v_close*v_rub_per_byn
  ) || jsonb_build_object(
    'current_overlimit_byn',v_over,'current_overlimit_rub',v_over*v_rub_per_byn,'current_penalty_byn',v_over*v_rate,'current_penalty_rub',v_over*v_rate*v_rub_per_byn,
    'forecast_expense_byn',v_forecast_exp,'forecast_expense_rub',v_forecast_exp*v_rub_per_byn,'forecast_overlimit_byn',v_over_f,'forecast_overlimit_rub',v_over_f*v_rub_per_byn,
    'forecast_penalty_byn',v_over_f*v_rate,'forecast_penalty_rub',v_over_f*v_rate*v_rub_per_byn,
    'forecast_norm_inventory_byn',v_forecast_exp*v_norm,'forecast_norm_inventory_rub',v_forecast_exp*v_norm*v_rub_per_byn,
    'order_headroom_byn',v_headroom,'order_headroom_rub',v_headroom*v_rub_per_byn
  ) || jsonb_build_object(
    'stockout_sku',v_zero,'need_order_sku',v_need,'orderable_sku',v_orderable,'excess_sku',v_excess,
    'recommended_order_units',v_order_units,'recommended_order_byn',v_order_byn,'recommended_order_rub',v_order_byn*v_rub_per_byn,
    'returnable_excess_byn',v_returnable_byn,'returnable_excess_rub',v_returnable_byn*v_rub_per_byn,
    'group900_excess_byn',v_group900_byn,'group900_excess_rub',v_group900_byn*v_rub_per_byn,
    'order_required_offset_byn',greatest(0,v_order_byn-v_headroom),'order_required_offset_rub',greatest(0,v_order_byn-v_headroom)*v_rub_per_byn,
    'false_cost_fallback_fixed_sku',v_false_fallback,'truck_decision',case when v_orderable=0 then 'SKIP' else 'MINIMAL_ORDER' end,
    'vitebsk_stock_date',v_stock_date,'chekhov_stock_date',v_chekhov_date,'overlimit_rate',v_rate
  );
  return v_result || public.warehouse_overlimit_dashboard_fields_v1(v_month);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.warehouse_control_get_dashboard_v2(p_month date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_month date; v_date date; v_norm numeric; v_byn_usd numeric; v_rub_usd numeric; v_rate numeric; v_rub_per_byn numeric;
  v_open numeric:=0; v_exp numeric:=0; v_close numeric:=0; v_in numeric:=0; v_rows int:=0; v_elapsed int:=1; v_days int:=30; v_is_open boolean:=false;
  v_forecast_exp numeric:=0; v_over numeric:=0; v_over_f numeric:=0; v_headroom numeric:=0;
  v_zero int:=0; v_need int:=0; v_orderable int:=0; v_excess int:=0; v_chekhov_date date; v_stock_date date;
  v_order_byn numeric:=0; v_returnable_byn numeric:=0; v_group900_byn numeric:=0; v_cycle int:=14;
  v_false_fallback int:=0; v_order_units numeric:=0; v_result jsonb;
begin
  if not public.warehouse_is_boss() then raise exception 'Нет доступа' using errcode='42501'; end if;
  if p_month is null then
    select report_month,report_date,row_count,opening_cost_byn,expense_cost_byn,closing_cost_byn,receipt_cost_byn
      into v_month,v_date,v_rows,v_open,v_exp,v_close,v_in
      from public.warehouse_cost_import_log order by report_date desc, imported_at desc limit 1;
  else
    select report_month,report_date,row_count,opening_cost_byn,expense_cost_byn,closing_cost_byn,receipt_cost_byn
      into v_month,v_date,v_rows,v_open,v_exp,v_close,v_in
      from public.warehouse_cost_import_log
      where report_month=date_trunc('month',p_month)::date
      order by report_date desc, imported_at desc limit 1;
  end if;
  select byn_per_usd,rub_per_usd,overlimit_rate,coalesce(order_cycle_days,14)
    into v_byn_usd,v_rub_usd,v_rate,v_cycle
    from public.warehouse_control_settings where id=1;
  v_cycle:=14;
  v_rub_per_byn:=v_rub_usd/v_byn_usd;
  if v_month is null then
    return jsonb_build_object('version','v4','has_data',false,'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'order_cycle_days',v_cycle);
  end if;
  v_norm:=public.warehouse_norm_factor(v_month);
  v_days:=extract(day from (date_trunc('month',v_month)+interval '1 month - 1 day'))::int;
  v_is_open := date_trunc('month',v_date)::date = date_trunc('month',v_month)::date;
  v_elapsed:=case when v_is_open then greatest(1,least(extract(day from v_date)::int,v_days)) else v_days end;
  v_forecast_exp:=case when v_is_open and v_elapsed<v_days then v_exp/v_elapsed*v_days else v_exp end;
  v_over:=greatest(0,v_open-v_exp*v_norm);
  v_over_f:=greatest(0,v_open-v_forecast_exp*v_norm);
  v_headroom:=greatest(0,v_forecast_exp*v_norm-v_close);
  select max(report_date) into v_stock_date from public.stock_balances where warehouse='Витебск' and report_date<=v_date;
  select max(snapshot_date) into v_chekhov_date from public.triovist_chekhov_stock where snapshot_date<=v_date;

  with hist_month as (
    select ph.sku, date_trunc('month',ph.month)::date m, greatest(0,sum(coalesce(ph.qty,0)))::numeric month_qty
    from public.purchase_history ph
    where ph.sku is not null and ph.month>=v_month-interval '1 year' and ph.month<v_month
    group by ph.sku,date_trunc('month',ph.month)::date
  ), hist as (
    select sku,
      coalesce(sum(month_qty) filter(where m>=v_month-interval '3 months' and m<v_month),0)/3.0 avg3_qty,
      coalesce(sum(month_qty) filter(where m=v_month-interval '1 year'),0) ly_qty
    from hist_month group by sku
  ), base0 as (
    select s.*,coalesce(h.avg3_qty,0) avg3_qty,coalesce(h.ly_qty,0) ly_qty,
      greatest(coalesce(s.expense_qty,0),0)::numeric current_positive_qty,
      c.qty_total chekhov_qty,c.box_qty,
      case when v_stock_date is null then greatest(0,coalesce(s.closing_qty,0)) when sb.sku is null then null else greatest(0,coalesce(sb.qty_avail,0)) end vitebsk_avail,
      (v_stock_date is not null and sb.sku is null) missing_in_stock_snapshot
    from public.warehouse_cost_snapshots s
    left join hist h on h.sku=s.sku
    left join public.triovist_chekhov_stock c on c.sku=s.sku and c.snapshot_date=v_chekhov_date
    left join public.stock_balances sb on sb.sku=s.sku and sb.warehouse='Витебск' and sb.report_date=v_stock_date
    where s.report_month=v_month
  ), base as (
    select b0.*,
      greatest(avg3_qty,ly_qty,0) hist_base_qty,
      case when v_is_open then current_positive_qty/v_elapsed*v_days else current_positive_qty end current_pace_qty
    from base0 b0
  ), demand as (
    select b.*,
      case
        when not v_is_open then greatest(current_positive_qty,hist_base_qty)
        when v_elapsed<=7 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.25)))
        when v_elapsed<=14 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.50)))
        else greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*2.00)))
      end monthly_forecast_qty
    from base b
  ), calc as (
    select d.*,
      ceil(monthly_forecast_qty/v_days*v_cycle) order_target_qty,
      ceil(monthly_forecast_qty*v_norm) norm_target_qty,
      greatest(0,ceil(monthly_forecast_qty/v_days*v_cycle)-vitebsk_avail) need_qty,
      greatest(0,vitebsk_avail-ceil(monthly_forecast_qty*v_norm)) excess_qty,
      case when monthly_forecast_qty>0 then vitebsk_avail/(monthly_forecast_qty/v_days) else null end days_cover
    from demand d
  ), final as (
    select c.*,
      case when c.need_qty<=0 or coalesce(c.chekhov_qty,0)<=0 then 0
           when coalesce(c.box_qty,0)>0 then least(floor(c.chekhov_qty/c.box_qty)*c.box_qty,ceil(c.need_qty/c.box_qty)*c.box_qty)
           else least(c.need_qty,c.chekhov_qty) end recommended_order_qty
    from calc c
  )
  select
    count(*) filter(where vitebsk_avail<=0 and monthly_forecast_qty>0),
    count(*) filter(where need_qty>0),
    count(*) filter(where recommended_order_qty>0),
    count(*) filter(where excess_qty>0),
    coalesce(sum(recommended_order_qty*unit_cost_byn),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku not like '900/%'),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku like '900/%'),0),
    count(*) filter(where missing_in_stock_snapshot and coalesce(closing_qty,0)>0),
    coalesce(sum(recommended_order_qty),0)
  into v_zero,v_need,v_orderable,v_excess,v_order_byn,v_returnable_byn,v_group900_byn,v_false_fallback,v_order_units
  from final;

  v_result := jsonb_build_object(
    'version','v4','has_data',true,'report_month',v_month,'report_date',v_date,'rows',v_rows,'norm_factor',v_norm,
    'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'fx_formula','BYN / BYN_USD * RUB_USD',
    'order_cycle_days',v_cycle,'order_logic','stable demand forecast × 14 days','forecast_model','closed month uses actual; open month uses 3m/LY baseline with capped current pace',
    'report_month_open',v_is_open,'forecast_elapsed_days',v_elapsed,'physical_stock_source','latest Vitebsk stock snapshot; absent SKU = 0',
    'opening_cost_byn',v_open,'expense_cost_byn',v_exp,'closing_cost_byn',v_close,'receipt_cost_byn',v_in,
    'opening_cost_rub',v_open*v_rub_per_byn,'expense_cost_rub',v_exp*v_rub_per_byn,'closing_cost_rub',v_close*v_rub_per_byn
  ) || jsonb_build_object(
    'current_overlimit_byn',v_over,'current_overlimit_rub',v_over*v_rub_per_byn,'current_penalty_byn',v_over*v_rate,'current_penalty_rub',v_over*v_rate*v_rub_per_byn,
    'forecast_expense_byn',v_forecast_exp,'forecast_expense_rub',v_forecast_exp*v_rub_per_byn,'forecast_overlimit_byn',v_over_f,'forecast_overlimit_rub',v_over_f*v_rub_per_byn,
    'forecast_penalty_byn',v_over_f*v_rate,'forecast_penalty_rub',v_over_f*v_rate*v_rub_per_byn,
    'forecast_norm_inventory_byn',v_forecast_exp*v_norm,'forecast_norm_inventory_rub',v_forecast_exp*v_norm*v_rub_per_byn,
    'order_headroom_byn',v_headroom,'order_headroom_rub',v_headroom*v_rub_per_byn
  ) || jsonb_build_object(
    'stockout_sku',v_zero,'need_order_sku',v_need,'orderable_sku',v_orderable,'excess_sku',v_excess,
    'recommended_order_units',v_order_units,'recommended_order_byn',v_order_byn,'recommended_order_rub',v_order_byn*v_rub_per_byn,
    'returnable_excess_byn',v_returnable_byn,'returnable_excess_rub',v_returnable_byn*v_rub_per_byn,
    'group900_excess_byn',v_group900_byn,'group900_excess_rub',v_group900_byn*v_rub_per_byn,
    'order_required_offset_byn',greatest(0,v_order_byn-v_headroom),'order_required_offset_rub',greatest(0,v_order_byn-v_headroom)*v_rub_per_byn,
    'false_cost_fallback_fixed_sku',v_false_fallback,'truck_decision',case when v_orderable=0 then 'SKIP' else 'MINIMAL_ORDER' end,
    'vitebsk_stock_date',v_stock_date,'chekhov_stock_date',v_chekhov_date,'overlimit_rate',v_rate
  );
  return v_result || public.warehouse_overlimit_dashboard_fields_v1(v_month);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.warehouse_vitebsk360_truth_v1(p_mode text DEFAULT 'unmatched'::text, p_search text DEFAULT ''::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
DECLARE
 v_stock_date date;
 v_cost_month date;
 v_cost_date date;
 v_chekhov_date date;
 v_row_count integer;
 v_total integer;
 v_missing integer;
 v_missing_positive integer;
 v_cost_only_value numeric;
 v_onhand numeric;
 v_free numeric;
 v_reserve numeric;
 v_other_unavailable numeric;
 v_stock_rows integer;
 v_cost_rows integer;
 v_open numeric;
 v_expense numeric;
 v_closing numeric;
 v_factor numeric;
 v_session jsonb;
 v_rows jsonb;
 v_limit integer := greatest(1,least(coalesce(p_limit,50),100));
 v_offset integer := greatest(0,coalesce(p_offset,0));
BEGIN
 IF NOT public.warehouse_is_boss() THEN
   RAISE EXCEPTION 'Нет доступа к директорскому складу Витебск' USING ERRCODE='42501';
 END IF;
 IF p_mode NOT IN ('unmatched','all') THEN
   RAISE EXCEPTION 'Недопустимый фильтр склада';
 END IF;
 IF length(coalesce(p_search,''))>100 THEN RAISE EXCEPTION 'Слишком длинный поиск'; END IF;
 SELECT max(report_date) INTO v_stock_date
 FROM public.stock_balances WHERE warehouse='Витебск';
 SELECT report_month, report_date, row_count, opening_cost_byn, expense_cost_byn, closing_cost_byn
 INTO v_cost_month,v_cost_date,v_cost_rows,v_open,v_expense,v_closing
 FROM public.warehouse_cost_import_log
 ORDER BY report_date DESC,imported_at DESC LIMIT 1;
 SELECT max(snapshot_date) INTO v_chekhov_date FROM public.triovist_chekhov_stock;
 IF v_stock_date IS NULL THEN
   RETURN jsonb_build_object('has_data',false,'warehouse','Витебск',
     'reason','Нет снимка физических остатков склада Витебск');
 END IF;
 SELECT count(*),coalesce(sum(qty_onhand),0),coalesce(sum(qty_reserve),0),
        coalesce(sum(qty_avail),0)
 INTO v_stock_rows,v_onhand,v_reserve,v_free
 FROM public.stock_balances
 WHERE warehouse='Витебск' AND report_date=v_stock_date;
 v_other_unavailable:=v_onhand-v_reserve-v_free;
 v_factor:=CASE WHEN v_cost_month IS NOT NULL
             THEN public.warehouse_norm_factor(v_cost_month) ELSE NULL END;
 SELECT jsonb_build_object(
   'id',id,'status',status,'started_at',started_at,'stock_report_date',stock_report_date,
   'sku_count',stock_sku_count,'stock_onhand',stock_qty_onhand,
   'note','Это замороженная база инвентаризации; она не должна заменяться новым снимком.')
 INTO v_session FROM public.warehouse_inventory_sessions
 WHERE warehouse='Витебск' AND status='active'
 ORDER BY started_at DESC LIMIT 1;

 WITH snapshot AS (
   SELECT sku,product,qty_onhand,qty_reserve,qty_avail
   FROM public.stock_balances
   WHERE warehouse='Витебск' AND report_date=v_stock_date
 ), costs AS (
   SELECT sku,product,closing_qty,unit_cost_byn
   FROM public.warehouse_cost_snapshots
   WHERE report_month=v_cost_month
 ), matched AS (
   SELECT coalesce(s.sku,c.sku) sku,coalesce(s.product,c.product) product,
      s.qty_onhand,s.qty_reserve,s.qty_avail,c.closing_qty,c.unit_cost_byn,
      CASE WHEN s.sku IS NULL THEN 'not_in_physical_snapshot'
           WHEN c.sku IS NULL THEN 'not_in_cost_report'
           ELSE 'matched' END source_state
   FROM snapshot s FULL OUTER JOIN costs c USING(sku)
 )
 SELECT count(*) FILTER (WHERE source_state<>'matched'),
        count(*) FILTER (WHERE source_state='not_in_physical_snapshot' AND closing_qty>0),
        coalesce(sum(greatest(0,coalesce(closing_qty,0))*coalesce(unit_cost_byn,0))
          FILTER (WHERE source_state='not_in_physical_snapshot'),0)
 INTO v_missing,v_missing_positive,v_cost_only_value FROM matched;

 WITH snapshot AS (
   SELECT sku,product,qty_onhand,qty_reserve,qty_avail
   FROM public.stock_balances WHERE warehouse='Витебск' AND report_date=v_stock_date
 ), costs AS (
   SELECT sku,product,closing_qty,unit_cost_byn
   FROM public.warehouse_cost_snapshots WHERE report_month=v_cost_month
 ), matched AS (
   SELECT coalesce(s.sku,c.sku) sku,coalesce(s.product,c.product) product,
      s.qty_onhand,s.qty_reserve,s.qty_avail,c.closing_qty,c.unit_cost_byn,
      CASE WHEN s.sku IS NULL THEN 'not_in_physical_snapshot'
           WHEN c.sku IS NULL THEN 'not_in_cost_report' ELSE 'matched' END source_state
   FROM snapshot s FULL OUTER JOIN costs c USING(sku)
 ), filtered AS (
   SELECT * FROM matched
   WHERE (p_mode='all' OR source_state<>'matched')
     AND (coalesce(p_search,'')='' OR sku ILIKE '%'||p_search||'%' OR product ILIKE '%'||p_search||'%')
 ), page AS (
   SELECT * FROM filtered ORDER BY
     CASE WHEN source_state='not_in_physical_snapshot' THEN 0
          WHEN source_state='not_in_cost_report' THEN 1 ELSE 2 END,
     CASE WHEN source_state='not_in_physical_snapshot'
          THEN greatest(0,coalesce(closing_qty,0))*coalesce(unit_cost_byn,0) ELSE 0 END DESC,sku
   LIMIT v_limit OFFSET v_offset
 )
 SELECT (SELECT count(*) FROM filtered),
        coalesce(jsonb_agg(jsonb_build_object(
          'sku',p.sku,'product',p.product,'physical_onhand',p.qty_onhand,
          'physical_reserve',p.qty_reserve,'physical_free',p.qty_avail,
          'cost_report_closing_qty',p.closing_qty,'unit_cost_byn',p.unit_cost_byn,
          'source_state',p.source_state,'unknown_not_zero',p.qty_onhand IS NULL
        )),'[]'::jsonb)
 INTO v_total,v_rows FROM page p;

 RETURN jsonb_build_object(
   'version','vitebsk360-v1','has_data',true,'warehouse','Витебск',
   'stock_date',v_stock_date,'stock_rows',v_stock_rows,
   'onhand_qty',v_onhand,'free_qty',v_free,'reserve_qty',v_reserve,
   'other_unavailable_qty',v_other_unavailable,
   'other_unavailable_note','Прочие ограничения доступности из 1С (не приписывать к резерву)',
   'cost_month',v_cost_month,'cost_date',v_cost_date,'cost_rows',v_cost_rows,
   'opening_cost_byn',v_open,'expense_cost_byn',v_expense,
   'closing_cost_byn',v_closing,'norm_factor',v_factor,
   'sn_overlimit_byn',public.warehouse_overlimit_calculate_v1(v_cost_month)->'byn_excess',
   'sn_raw_byn',null,
   'formula','SN = MAX(0; начальный остаток − себестоимость реализации × коэффициент месяца)',
   'overlimit_financial',public.warehouse_overlimit_calculate_v1(v_cost_month),
   'unmatched_sku',v_missing,'cost_skus_not_in_physical_positive',v_missing_positive,
   'cost_only_value_byn',v_cost_only_value,
   'chekhov_date_reference_only',v_chekhov_date,
   'active_inventory',v_session,
   'mode',p_mode,'total',v_total,'offset',v_offset,'limit',v_limit,'rows',v_rows,
   'warning','Стоимость и количество из разных отчётов не складываются и не заменяют друг друга. Инвентаризация использует отдельный зафиксированный снимок.');
END;
$function$
;

CREATE OR REPLACE FUNCTION public.warehouse_control_get_dashboard_v1()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_month date; v_date date; v_norm numeric; v_byn_usd numeric; v_rub_usd numeric; v_rate numeric; v_rub_per_byn numeric;
  v_open numeric:=0; v_exp numeric:=0; v_close numeric:=0; v_in numeric:=0; v_rows int:=0; v_elapsed int:=1; v_days int:=30; v_is_open boolean:=false;
  v_forecast_exp numeric:=0; v_over numeric:=0; v_over_f numeric:=0; v_headroom numeric:=0;
  v_zero int:=0; v_need int:=0; v_orderable int:=0; v_excess int:=0; v_chekhov_date date; v_stock_date date;
  v_order_byn numeric:=0; v_returnable_byn numeric:=0; v_group900_byn numeric:=0; v_cycle int:=14;
  v_false_fallback int:=0; v_order_units numeric:=0; v_result jsonb;
begin
  if not public.warehouse_is_boss() then raise exception 'Нет доступа' using errcode='42501'; end if;
  select report_month,report_date,row_count,opening_cost_byn,expense_cost_byn,closing_cost_byn,receipt_cost_byn
    into v_month,v_date,v_rows,v_open,v_exp,v_close,v_in
    from public.warehouse_cost_import_log order by report_date desc, imported_at desc limit 1;
  select byn_per_usd,rub_per_usd,overlimit_rate,coalesce(order_cycle_days,14)
    into v_byn_usd,v_rub_usd,v_rate,v_cycle
    from public.warehouse_control_settings where id=1;
  v_cycle:=14;
  v_rub_per_byn:=v_rub_usd/v_byn_usd;
  if v_month is null then
    return jsonb_build_object('version','v4','has_data',false,'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'order_cycle_days',v_cycle);
  end if;
  v_norm:=public.warehouse_norm_factor(v_month);
  v_days:=extract(day from (date_trunc('month',v_month)+interval '1 month - 1 day'))::int;
  v_is_open := date_trunc('month',v_date)::date = date_trunc('month',v_month)::date;
  v_elapsed:=case when v_is_open then greatest(1,least(extract(day from v_date)::int,v_days)) else v_days end;
  v_forecast_exp:=case when v_is_open and v_elapsed<v_days then v_exp/v_elapsed*v_days else v_exp end;
  v_over:=greatest(0,v_open-v_exp*v_norm);
  v_over_f:=greatest(0,v_open-v_forecast_exp*v_norm);
  v_headroom:=greatest(0,v_forecast_exp*v_norm-v_close);
  select max(report_date) into v_stock_date from public.stock_balances where warehouse='Витебск';
  select max(snapshot_date) into v_chekhov_date from public.triovist_chekhov_stock;

  with hist_month as (
    select ph.sku, date_trunc('month',ph.month)::date m, greatest(0,sum(coalesce(ph.qty,0)))::numeric month_qty
    from public.purchase_history ph
    where ph.sku is not null and ph.month>=v_month-interval '1 year' and ph.month<v_month
    group by ph.sku,date_trunc('month',ph.month)::date
  ), hist as (
    select sku,
      coalesce(sum(month_qty) filter(where m>=v_month-interval '3 months' and m<v_month),0)/3.0 avg3_qty,
      coalesce(sum(month_qty) filter(where m=v_month-interval '1 year'),0) ly_qty
    from hist_month group by sku
  ), base0 as (
    select s.*,coalesce(h.avg3_qty,0) avg3_qty,coalesce(h.ly_qty,0) ly_qty,
      greatest(coalesce(s.expense_qty,0),0)::numeric current_positive_qty,
      c.qty_total chekhov_qty,c.box_qty,
      case when v_stock_date is null then greatest(0,coalesce(s.closing_qty,0)) when sb.sku is null then null else greatest(0,coalesce(sb.qty_avail,0)) end vitebsk_avail,
      (v_stock_date is not null and sb.sku is null) missing_in_stock_snapshot
    from public.warehouse_cost_snapshots s
    left join hist h on h.sku=s.sku
    left join public.triovist_chekhov_stock c on c.sku=s.sku and c.snapshot_date=v_chekhov_date
    left join public.stock_balances sb on sb.sku=s.sku and sb.warehouse='Витебск' and sb.report_date=v_stock_date
    where s.report_month=v_month
  ), base as (
    select b0.*,
      greatest(avg3_qty,ly_qty,0) hist_base_qty,
      case when v_is_open then current_positive_qty/v_elapsed*v_days else current_positive_qty end current_pace_qty
    from base0 b0
  ), demand as (
    select b.*,
      case
        when not v_is_open then greatest(current_positive_qty,hist_base_qty)
        when v_elapsed<=7 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.25)))
        when v_elapsed<=14 then greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*1.50)))
        else greatest(current_positive_qty,hist_base_qty,least(current_pace_qty,greatest(current_positive_qty,hist_base_qty*2.00)))
      end monthly_forecast_qty
    from base b
  ), calc as (
    select d.*,
      ceil(monthly_forecast_qty/v_days*v_cycle) order_target_qty,
      ceil(monthly_forecast_qty*v_norm) norm_target_qty,
      greatest(0,ceil(monthly_forecast_qty/v_days*v_cycle)-vitebsk_avail) need_qty,
      greatest(0,vitebsk_avail-ceil(monthly_forecast_qty*v_norm)) excess_qty,
      case when monthly_forecast_qty>0 then vitebsk_avail/(monthly_forecast_qty/v_days) else null end days_cover
    from demand d
  ), final as (
    select c.*,
      case when c.need_qty<=0 or coalesce(c.chekhov_qty,0)<=0 then 0
           when coalesce(c.box_qty,0)>0 then least(floor(c.chekhov_qty/c.box_qty)*c.box_qty,ceil(c.need_qty/c.box_qty)*c.box_qty)
           else least(c.need_qty,c.chekhov_qty) end recommended_order_qty
    from calc c
  )
  select
    count(*) filter(where vitebsk_avail<=0 and monthly_forecast_qty>0),
    count(*) filter(where need_qty>0),
    count(*) filter(where recommended_order_qty>0),
    count(*) filter(where excess_qty>0),
    coalesce(sum(recommended_order_qty*unit_cost_byn),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku not like '900/%'),0),
    coalesce(sum(excess_qty*unit_cost_byn) filter(where sku like '900/%'),0),
    count(*) filter(where missing_in_stock_snapshot and coalesce(closing_qty,0)>0),
    coalesce(sum(recommended_order_qty),0)
  into v_zero,v_need,v_orderable,v_excess,v_order_byn,v_returnable_byn,v_group900_byn,v_false_fallback,v_order_units
  from final;

  v_result := jsonb_build_object(
    'version','v4','has_data',true,'report_month',v_month,'report_date',v_date,'rows',v_rows,'norm_factor',v_norm,
    'byn_per_usd',v_byn_usd,'rub_per_usd',v_rub_usd,'rub_per_byn',v_rub_per_byn,'fx_formula','BYN / BYN_USD * RUB_USD',
    'order_cycle_days',v_cycle,'order_logic','stable demand forecast × 14 days','forecast_model','closed month uses actual; open month uses 3m/LY baseline with capped current pace',
    'report_month_open',v_is_open,'forecast_elapsed_days',v_elapsed,'physical_stock_source','latest Vitebsk stock snapshot; absent SKU = 0',
    'opening_cost_byn',v_open,'expense_cost_byn',v_exp,'closing_cost_byn',v_close,'receipt_cost_byn',v_in,
    'opening_cost_rub',v_open*v_rub_per_byn,'expense_cost_rub',v_exp*v_rub_per_byn,'closing_cost_rub',v_close*v_rub_per_byn
  ) || jsonb_build_object(
    'current_overlimit_byn',v_over,'current_overlimit_rub',v_over*v_rub_per_byn,'current_penalty_byn',v_over*v_rate,'current_penalty_rub',v_over*v_rate*v_rub_per_byn,
    'forecast_expense_byn',v_forecast_exp,'forecast_expense_rub',v_forecast_exp*v_rub_per_byn,'forecast_overlimit_byn',v_over_f,'forecast_overlimit_rub',v_over_f*v_rub_per_byn,
    'forecast_penalty_byn',v_over_f*v_rate,'forecast_penalty_rub',v_over_f*v_rate*v_rub_per_byn,
    'forecast_norm_inventory_byn',v_forecast_exp*v_norm,'forecast_norm_inventory_rub',v_forecast_exp*v_norm*v_rub_per_byn,
    'order_headroom_byn',v_headroom,'order_headroom_rub',v_headroom*v_rub_per_byn
  ) || jsonb_build_object(
    'stockout_sku',v_zero,'need_order_sku',v_need,'orderable_sku',v_orderable,'excess_sku',v_excess,
    'recommended_order_units',v_order_units,'recommended_order_byn',v_order_byn,'recommended_order_rub',v_order_byn*v_rub_per_byn,
    'returnable_excess_byn',v_returnable_byn,'returnable_excess_rub',v_returnable_byn*v_rub_per_byn,
    'group900_excess_byn',v_group900_byn,'group900_excess_rub',v_group900_byn*v_rub_per_byn,
    'order_required_offset_byn',greatest(0,v_order_byn-v_headroom),'order_required_offset_rub',greatest(0,v_order_byn-v_headroom)*v_rub_per_byn,
    'false_cost_fallback_fixed_sku',v_false_fallback,'truck_decision',case when v_orderable=0 then 'SKIP' else 'MINIMAL_ORDER' end,
    'vitebsk_stock_date',v_stock_date,'chekhov_stock_date',v_chekhov_date,'overlimit_rate',v_rate
  );
  return v_result || public.warehouse_overlimit_dashboard_fields_v1(v_month);
end;
$function$
;
