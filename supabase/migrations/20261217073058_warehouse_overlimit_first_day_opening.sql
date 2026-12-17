-- An opening balance dated on day one covers the entire month's starting stock.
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
