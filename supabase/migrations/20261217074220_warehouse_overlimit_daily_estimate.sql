-- Estimate realized cost from the complete daily branch sales feed and monthly 1C inventory valuation.
-- Never substitute an estimate for a direct cost-of-sales report or for the official RUB reconciliation.
create function public.warehouse_overlimit_daily_estimate_v1(p_month date,p_cost_date date,p_cost_rows integer)
returns jsonb language sql stable security invoker set search_path='' as $$
 with bounds as (
   select date_trunc('month',p_month)::date month_start,
     least(p_cost_date,(date_trunc('month',p_month)+interval '1 month - 1 day')::date,
       (now() at time zone 'Europe/Minsk')::date) cutoff
 ), runs as materialized (
   select distinct on (r.report_day) r.id,r.report_day,r.source_message_at
   from public.crm_daily_sales_runs_v4 r cross join bounds b
   where r.branch='Витебск' and r.report_day between b.month_start and b.cutoff and r.source_message_at<=now()
   order by r.report_day,r.source_message_at desc,r.id desc
 ), missing_days as (
   select b.month_start+g.n as missing_day from bounds b
   cross join lateral generate_series(0,b.cutoff-b.month_start) g(n)
   where not exists(select 1 from runs r where r.report_day=b.month_start+g.n)
 ), covered as (
   select b.*,coalesce((select min(missing_day)-1 from missing_days),b.cutoff) through_day
   from bounds b
 ), sold as materialized (
   select trim(r.sku) sku,min(r.product) product,sum(r.qty) qty,sum(r.revenue) revenue
   from runs d join public.crm_daily_sales_rows_v4 r on r.run_id=d.id cross join covered c
   where d.report_day<=c.through_day group by trim(r.sku)
 ), costs as materialized (
   select sku,case
      when expense_qty<>0 and expense_cost_byn/nullif(expense_qty,0)>0 then expense_cost_byn/expense_qty
      when unit_cost_byn>0 then unit_cost_byn
      when opening_qty>0 and opening_cost_byn>0 then opening_cost_byn/opening_qty
      when receipt_qty>0 and receipt_cost_byn>0 then receipt_cost_byn/receipt_qty
      end unit_cost
   from public.warehouse_cost_snapshots where report_month=date_trunc('month',p_month)::date and report_date=p_cost_date
 ), priced as materialized (
   select s.*,c.unit_cost from sold s left join costs c using(sku)
 ), totals as (
   select round(coalesce(sum(qty*unit_cost),0),2) amount,coalesce(sum(qty),0) quantity,
      coalesce(sum(abs(qty)),0) activity_qty,
      count(*) filter(where qty<>0 and unit_cost is not null) priced_skus,
      count(*) filter(where qty<>0 and unit_cost is null) missing_skus,
      coalesce(sum(abs(qty)) filter(where unit_cost is null),0) missing_qty,
      coalesce(sum(revenue) filter(where qty<>0 and unit_cost is null),0) missing_revenue,
      coalesce(sum(abs(qty)) filter(where unit_cost is not null),0) valued_qty
   from priced
 )
 select jsonb_build_object('amount',case when c.through_day>=c.month_start and p_cost_rows>0
        and (select count(*) from costs)=p_cost_rows and (t.activity_qty=0 or t.priced_skus>0) then t.amount end,
   'quantity',t.quantity,'through',case when c.through_day>=c.month_start then c.through_day end,
   'cost_date',p_cost_date,'priced_skus',t.priced_skus,'missing_skus',t.missing_skus,'missing_qty',t.missing_qty,
   'missing_revenue',round(t.missing_revenue,2),'missing_sample',coalesce((select jsonb_agg(to_jsonb(x)) from
      (select sku,product,qty,round(revenue,2) revenue from priced where qty<>0 and unit_cost is null order by abs(qty) desc,sku limit 10) x),'[]'::jsonb),
   'coverage_pct',case when t.activity_qty=0 then 100 else round(t.valued_qty/t.activity_qty*100,2) end,
   'covered_days',greatest(0,c.through_day-c.month_start+1),'expected_days',greatest(0,c.cutoff-c.month_start+1),
   'missing_days',coalesce((select jsonb_agg(missing_day order by missing_day) from missing_days),'[]'::jsonb))
 from covered c cross join totals t;
$$;
revoke all on function public.warehouse_overlimit_daily_estimate_v1(date,date,integer) from public,anon,authenticated;

create or replace function public.warehouse_overlimit_calculate_v1(p_month date) returns jsonb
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
  daily_estimate jsonb;
  using_estimate boolean:=false;
begin
  if month_start is null then return '{}'::jsonb; end if;
  select * into byn_open from public.warehouse_cost_import_log
  where report_month=month_start order by report_date desc,imported_at desc limit 1;
  select * into byn_sales from public.warehouse_overlimit_sources_v1
  where report_month=month_start and currency='BYN' and kind='realization' and report_through<=today
  order by report_through desc,source_at desc,id desc limit 1;
  if byn_sales.amount is null and byn_open.report_date is not null then
    daily_estimate:=public.warehouse_overlimit_daily_estimate_v1(month_start,byn_open.report_date,byn_open.row_count);
    if daily_estimate->>'amount' is not null then
      using_estimate:=true;
      byn_sales.amount:=(daily_estimate->>'amount')::numeric;
      byn_sales.quantity:=(daily_estimate->>'quantity')::numeric;
      byn_sales.report_through:=(daily_estimate->>'through')::date;
      byn_sales.source_file:='Реализации за день — Витебск + себестоимость товаров организаций';
      byn_sales.note:='Расчётная себестоимость: нетто-количество продаж и возвратов умножено на среднюю себестоимость расхода SKU из 1С; при её отсутствии — известную стоимость запаса/прихода. Позиции без цены показаны отдельно.';
    end if;
  end if;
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
    rub_complete:=rub_sales.report_through=month_end and today>month_end;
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
    'byn_realization_estimated',using_estimate,'daily_estimate',daily_estimate,
    'byn_realization',byn_sales.amount,'byn_realization_qty',byn_sales.quantity,
    'byn_realization_source',byn_sales.source_file,'byn_realization_note',byn_sales.note,'byn_through',byn_sales.report_through,
    'byn_excess',byn_excess,'byn_penalty',byn_penalty,'byn_forecast_excess',byn_forecast,'byn_forecast_penalty',round(byn_forecast*rate,2),
    'rub_opening',rub_open.amount,'rub_opening_qty',rub_open.quantity,'rub_opening_source',rub_open.source_file,
    'rub_realization',rub_sales.amount,'rub_realization_qty',rub_sales.quantity,'rub_realization_source',rub_sales.source_file,
    'rub_through',rub_sales.report_through,'rub_excess',rub_excess,'rub_penalty',rub_penalty,
    'rub_forecast_excess',rub_forecast,'rub_forecast_penalty',round(rub_forecast*rate,2),
    'co',co_json,'reconciled',coalesce(reconciled,false),
    'status',case when reconciled then 'reconciled' when rub_complete and co.id is not null then 'discrepancy'
      when rub_excess is not null then 'rub_pending' when using_estimate then 'byn_estimate' when byn_excess is not null then 'byn_preliminary' else 'missing_realization' end);
end $$;
