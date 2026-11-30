-- Both exact-SKU import formats store the same cumulative sales in BYN.
-- The newer format also records quantities. Exclude legacy filters and invalid snapshots.
CREATE OR REPLACE FUNCTION public.crm_promotion_sales_truth_v236360(p_promotion_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  p public.promotions%rowtype;
  v_skus text[] := array[]::text[];
  v_item_count int := 0;
  v_start_month date;
  v_end_month date;
  v_target_date date;
  v_target_month date;
  v_full_period boolean := false;
  v_name_norm text := '';
  v_id_exists boolean := false;
  v_name_id_count int := 0;
  v_name_any_count int := 0;
  v_match_mode text := 'no_history';
  v_match_warning boolean := true;
  v_calendar_sales numeric := 0;
  v_calendar_qty numeric := 0;
  v_calendar_activity_rows integer := 0;
  v_calendar_month_breakdown jsonb := '[]'::jsonb;
  v_prelaunch_month date;
  v_prelaunch_sales numeric := 0;
  v_prelaunch_qty numeric := 0;
  v_covered_full_month_sales numeric := 0;
  v_sales_1c numeric := 0;
  v_effective numeric := 0;
  v_exact_total numeric := 0;
  v_exact_ready boolean := true;
  v_cursor date;
  v_month_end date;
  v_seg_start date;
  v_seg_end date;
  v_base numeric;
  v_end numeric;
  v_month_total numeric;
  v_quality text := 'preliminary_month';
  v_label text := '';
  v_source text := '1c_preliminary';
  v_sales_exact boolean := false;
  v_manual_conflict boolean := false;
  v_confirmed numeric := null;
begin
  select * into p
  from public.promotions
  where id=p_promotion_id;

  if p.id is null then
    raise exception 'PROMOTION_NOT_FOUND';
  end if;

  select
    coalesce(array_agg(distinct trim(i.sku)) filter(where trim(coalesce(i.sku,''))<>''),array[]::text[]),
    count(*) filter(where trim(coalesce(i.sku,''))<>'')
  into v_skus,v_item_count
  from public.promotion_items i
  where i.promotion_id=p.id;

  if v_item_count=0 then
    return jsonb_build_object(
      'promotion_id',p.id,
      'scope_mode','legacy',
      'sales_exact',false,
      'manual_conflict',false,
      'confirmed_sales',p.confirmed_sales
    );
  end if;

  v_start_month:=date_trunc('month',p.start_date)::date;
  v_end_month:=date_trunc('month',p.end_date)::date;
  v_prelaunch_month:=(v_start_month-interval '1 month')::date;
  v_target_date:=least(current_date,p.end_date);
  v_target_month:=date_trunc('month',v_target_date)::date;
  v_full_period:=
    p.start_date=v_start_month
    and p.end_date=(v_end_month+interval '1 month - 1 day')::date;
  v_confirmed:=p.confirmed_sales;
  v_name_norm:=lower(regexp_replace(trim(coalesce(p.client_name,'')),'\s+',' ','g'));

  select exists(
    select 1 from public.purchase_history h
    where p.client_id is not null and h.client_id=p.client_id
  ) into v_id_exists;

  select
    count(distinct h.client_id) filter(where h.client_id is not null),
    count(*)
  into v_name_id_count,v_name_any_count
  from public.purchase_history h
  where v_name_norm<>''
    and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm;

  if p.client_id is not null and v_id_exists then
    v_match_mode:='client_id'; v_match_warning:=false;
  elsif v_name_norm<>'' and v_name_id_count=1 then
    v_match_mode:='name_unique_fallback'; v_match_warning:=true;
  elsif p.client_id is null and v_name_norm<>'' and v_name_any_count>0 and v_name_id_count<=1 then
    v_match_mode:='name_only'; v_match_warning:=true;
  elsif v_name_norm<>'' and v_name_id_count>1 then
    v_match_mode:='name_ambiguous'; v_match_warning:=true;
  else
    v_match_mode:='no_history'; v_match_warning:=true;
  end if;

  if v_match_mode='name_ambiguous' then
    return jsonb_build_object(
      'promotion_id',p.id,'scope_mode','exact_sku','item_count',v_item_count,
      'client_match_mode',v_match_mode,'client_match_warning',true,
      'current_sales_1c',0,'current_sales_calendar_month',0,
      'calendar_month_breakdown','[]'::jsonb,
      'prelaunch_month',v_prelaunch_month,'prelaunch_sales',0,'prelaunch_qty',0,
      'total_with_prelaunch',coalesce(v_confirmed,0),
      'prelaunch_separate_from_plan',true,
      'covered_full_month_sales',0,'effective_sales',coalesce(v_confirmed,0),
      'sales_source',case when v_confirmed is null then 'unavailable' else 'confirmed_manual' end,
      'sales_exact',false,'manual_conflict',false,
      'confirmed_sales',v_confirmed,'data_quality','client_match_ambiguous',
      'sales_label','Нельзя надёжно сопоставить клиента CRM с историей 1С'
    );
  end if;

  select
    coalesce(sum(h.revenue),0)::numeric,
    coalesce(sum(h.qty),0)::numeric,
    count(*) filter(where abs(coalesce(h.revenue,0))>0.0001 or abs(coalesce(h.qty,0))>0.0001)
  into v_calendar_sales,v_calendar_qty,v_calendar_activity_rows
  from public.purchase_history h
  where (
      (v_match_mode='client_id' and h.client_id=p.client_id)
      or (v_match_mode in ('name_unique_fallback','name_only')
          and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm)
    )
    and h.month between v_start_month and v_end_month
    and trim(coalesce(h.sku,''))=any(v_skus);

  with months as (
    select gs::date as month_start,
           (gs+interval '1 month - 1 day')::date as month_end
    from generate_series(v_start_month::timestamp,v_end_month::timestamp,interval '1 month') gs
  ),
  hist as (
    select h.month,
           coalesce(sum(h.revenue),0)::numeric as sales,
           coalesce(sum(h.qty),0)::numeric as qty
    from public.purchase_history h
    where (
        (v_match_mode='client_id' and h.client_id=p.client_id)
        or (v_match_mode in ('name_unique_fallback','name_only')
            and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm)
      )
      and h.month between v_start_month and v_end_month
      and trim(coalesce(h.sku,''))=any(v_skus)
    group by h.month
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'month',m.month_start,
      'sales',round(coalesce(h.sales,0),2),
      'qty',round(coalesce(h.qty,0),2),
      'period_from',greatest(p.start_date,m.month_start),
      'period_to',least(p.end_date,m.month_end),
      'full_month_inside',p.start_date<=m.month_start and p.end_date>=m.month_end,
      'boundary_partial',not (p.start_date<=m.month_start and p.end_date>=m.month_end),
      'boundary_side',case
        when p.start_date>m.month_start and p.end_date<m.month_end then 'start_end'
        when p.start_date>m.month_start then 'start'
        when p.end_date<m.month_end then 'end'
        else 'full'
      end
    )
    order by m.month_start
  ),'[]'::jsonb)
  into v_calendar_month_breakdown
  from months m
  left join hist h on h.month=m.month_start;

  select
    coalesce(sum(h.revenue),0)::numeric,
    coalesce(sum(h.qty),0)::numeric
  into v_prelaunch_sales,v_prelaunch_qty
  from public.purchase_history h
  where (
      (v_match_mode='client_id' and h.client_id=p.client_id)
      or (v_match_mode in ('name_unique_fallback','name_only')
          and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm)
    )
    and h.month=v_prelaunch_month
    and trim(coalesce(h.sku,''))=any(v_skus);

  select coalesce(sum(h.revenue),0)::numeric
  into v_covered_full_month_sales
  from public.purchase_history h
  where (
      (v_match_mode='client_id' and h.client_id=p.client_id)
      or (v_match_mode in ('name_unique_fallback','name_only')
          and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm)
    )
    and h.month between v_start_month and v_end_month
    and h.month>=p.start_date
    and (h.month+interval '1 month - 1 day')::date<=p.end_date
    and trim(coalesce(h.sku,''))=any(v_skus);

  if current_date<p.start_date then
    v_sales_1c:=0;
    v_effective:=0;
    v_quality:='future';
    v_label:='Акция ещё не началась';
    v_source:='future';
    v_sales_exact:=true;
  elsif v_full_period then
    v_sales_1c:=v_calendar_sales;
    v_effective:=v_sales_1c;
    v_sales_exact:=true;
    v_source:='1c_exact';
    if current_date>p.end_date then
      v_quality:='exact_closed_month';
      v_label:='Точно по закрытым календарным месяцам 1С';
    else
      v_quality:='live_month';
      v_label:='Текущий накопительный итог календарных месяцев 1С';
    end if;
  else
    if v_calendar_activity_rows=0 then
      v_sales_1c:=0;
      v_effective:=0;
      v_sales_exact:=true;
      v_source:='1c_exact_zero';
      if current_date>p.end_date then
        v_quality:='exact_zero_period';
        v_label:='Точный нулевой факт: по SKU акции в затронутых календарных месяцах 1С нет продаж и количества';
      else
        v_quality:='exact_zero_live';
        v_label:='На текущий момент по SKU акции в затронутых календарных месяцах 1С нет продаж и количества';
      end if;
    else
      v_exact_total:=0;
      v_exact_ready:=true;
      v_cursor:=v_start_month;

    while v_cursor<=v_target_month loop
      v_month_end:=(v_cursor+interval '1 month - 1 day')::date;
      v_seg_start:=greatest(p.start_date,v_cursor);
      v_seg_end:=least(v_target_date,p.end_date,v_month_end);

      if v_seg_start<=v_seg_end then
        if v_seg_start=v_cursor then
          v_base:=0;
        else
          select s.cumulative_sales
          into v_base
          from public.promotion_sales_snapshots s
          where s.promotion_id=p.id
            and s.report_month=v_cursor
            and s.scope_version in ('exact_sku_v236360', 'exact_sku_qty_v236375')
            and (s.snapshot_at at time zone 'Europe/Minsk')::date<v_seg_start
          order by s.snapshot_at desc
          limit 1;

          if v_base is null then
            v_exact_ready:=false;
          end if;
        end if;

        if v_exact_ready then
          if v_seg_end=v_month_end and current_date>v_month_end then
            select coalesce(sum(h.revenue),0)::numeric
            into v_month_total
            from public.purchase_history h
            where (
                (v_match_mode='client_id' and h.client_id=p.client_id)
                or (v_match_mode in ('name_unique_fallback','name_only')
                    and lower(regexp_replace(trim(coalesce(h.client_name,'')),'\s+',' ','g'))=v_name_norm)
              )
              and h.month=v_cursor
              and trim(coalesce(h.sku,''))=any(v_skus);
            v_end:=v_month_total;
          else
            select s.cumulative_sales
            into v_end
            from public.promotion_sales_snapshots s
            where s.promotion_id=p.id
              and s.report_month=v_cursor
              and s.scope_version in ('exact_sku_v236360', 'exact_sku_qty_v236375')
              and (s.snapshot_at at time zone 'Europe/Minsk')::date=v_seg_end
            order by s.snapshot_at desc
            limit 1;

            if v_end is null then
              v_exact_ready:=false;
            end if;
          end if;
        end if;

        if v_exact_ready then
          v_exact_total:=v_exact_total+coalesce(v_end,0)-coalesce(v_base,0);
        end if;
      end if;

      exit when not v_exact_ready;
      v_cursor:=(v_cursor+interval '1 month')::date;
    end loop;

    if v_exact_ready then
      v_sales_1c:=round(v_exact_total,2);
      v_effective:=v_sales_1c;
      v_sales_exact:=true;
      v_source:='1c_exact';
      if current_date>p.end_date then
        v_quality:='exact_snapshots';
        v_label:='Точно по SKU и накопительным снимкам 1С внутри периода акции';
      else
        v_quality:='snapshot_live';
        v_label:='По точным SKU и накопительным снимкам 1С на текущий момент';
      end if;
    else
      v_sales_1c:=v_calendar_sales;
      v_sales_exact:=false;
      v_quality:='preliminary_month';
      if v_confirmed is not null then
        if v_confirmed+0.01<v_covered_full_month_sales then
          v_manual_conflict:=true;
          v_effective:=v_covered_full_month_sales;
          v_source:='1c_proven_minimum';
          v_label:='Ручной итог ниже доказанных продаж 1С по полным месяцам внутри акции. Показан подтверждённый минимум 1С; требуется сверка.';
        else
          v_effective:=v_confirmed;
          v_source:='confirmed_manual';
          v_label:='Неполный период: итог подтверждён руководителем. Продажи 1С по затронутым календарным месяцам показываются отдельно как справочные.';
        end if;
      else
        v_effective:=v_calendar_sales;
        v_source:='1c_preliminary';
        v_label:='Недостаточно точных снимков 1С для границ акции; показан предварительный оборот по затронутым календарным месяцам.';
      end if;
    end if;
    end if;
  end if;

  if v_sales_exact and v_confirmed is not null and abs(v_confirmed-v_sales_1c)>0.01 then
    v_manual_conflict:=true;
    v_effective:=v_sales_1c;
    v_source:='1c_exact';
    v_label:=v_label||'. Ранее подтверждённая вручную сумма отличается и больше не перекрывает точный факт 1С.';
  end if;

  if v_match_mode='name_unique_fallback' then
    v_label:=v_label||'. Клиент сопоставлен по уникальному точному названию.';
  elsif v_match_mode='name_only' then
    v_label:=v_label||'. Клиент сопоставлен по точному названию.';
  elsif v_match_mode='no_history' then
    v_label:=v_label||'. По клиенту нет строк в истории 1С.';
  end if;

  return jsonb_build_object(
    'promotion_id',p.id,
    'scope_mode','exact_sku',
    'item_count',v_item_count,
    'client_match_mode',v_match_mode,
    'client_match_warning',v_match_warning,
    'current_sales_1c',round(v_sales_1c,2),
    'current_sales_calendar_month',round(v_calendar_sales,2),
    'current_qty_calendar_month',round(v_calendar_qty,2),
    'calendar_month_breakdown',v_calendar_month_breakdown,
    'prelaunch_month',v_prelaunch_month,
    'prelaunch_sales',round(v_prelaunch_sales,2),
    'prelaunch_qty',round(v_prelaunch_qty,2),
    'total_with_prelaunch',round(coalesce(v_effective,0)+coalesce(v_prelaunch_sales,0),2),
    'prelaunch_separate_from_plan',true,
    'covered_full_month_sales',round(v_covered_full_month_sales,2),
    'effective_sales',round(v_effective,2),
    'sales_source',v_source,
    'sales_exact',v_sales_exact,
    'manual_conflict',v_manual_conflict,
    'confirmed_sales',v_confirmed,
    'data_quality',v_quality,
    'sales_label',v_label
  );
end;
$function$
;
