-- The overview may show an exact subtotal through a recent snapshot.
-- Financial closing still uses the canonical end of the promotion.

CREATE OR REPLACE FUNCTION public.crm_promotion_sales_truth_for_day_v1(p_promotion_id uuid,p_report_day date)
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
  v_target_date:=least(current_date,p.end_date,coalesce(p_report_day,current_date));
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
            and (p_report_day is null or (s.snapshot_at at time zone 'Europe/Minsk')::date=v_seg_start-1)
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

revoke all on function public.crm_promotion_sales_truth_for_day_v1(uuid,date) from public,anon,authenticated;
grant execute on function public.crm_promotion_sales_truth_for_day_v1(uuid,date) to service_role;

create or replace function public.crm_promotion_sales_truth_v236360(p_promotion_id uuid)
returns jsonb language sql security invoker set search_path='' as $$
 select public.crm_promotion_sales_truth_for_day_v1(p_promotion_id,null);
$$;

create function public.crm_promotion_live_fact_v1(p_id uuid)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
 p public.promotions%rowtype;
 cutoff public.promotion_sales_snapshots%rowtype;
 report_day date;
 first_month date;
 fact jsonb;
begin
 select * into p from public.promotions where id=p_id;
 if not found or p.status<>'in_work' or current_date not between p.start_date and p.end_date or p.confirmed_sales is not null then
  return '{}'::jsonb;
 end if;
 first_month:=date_trunc('month',p.start_date)::date;
 if first_month<>p.start_date and not exists (
  select 1 from public.promotion_sales_snapshots s
  where s.promotion_id=p.id and s.report_month=first_month
    and s.scope_version in ('exact_sku_v236360','exact_sku_qty_v236375')
    and (s.snapshot_at at time zone 'Europe/Minsk')::date=p.start_date-1
 ) then
  return jsonb_build_object('issue','missing_start_snapshot');
 end if;
 select s.* into cutoff from public.promotion_sales_snapshots s
 where s.promotion_id=p.id and s.scope_version in ('exact_sku_v236360','exact_sku_qty_v236375')
   and s.source_message_at between now()-interval '72 hours' and now()
   and (s.snapshot_at at time zone 'Europe/Minsk')::date between p.start_date and current_date
   and s.report_month=date_trunc('month',s.snapshot_at at time zone 'Europe/Minsk')::date
 order by s.snapshot_at desc,s.source_message_at desc limit 1;
 if not found then return jsonb_build_object('issue','missing_recent_snapshot');end if;
 report_day:=(cutoff.snapshot_at at time zone 'Europe/Minsk')::date;
 fact:=public.crm_promotion_sales_truth_for_day_v1(p.id,report_day);
 if fact->>'sales_exact'='true' and fact->>'client_match_mode'='client_id'
   and fact->>'scope_mode'='exact_sku' and fact->>'data_quality'='snapshot_live'
   and fact->>'manual_conflict'='false' then
  return jsonb_build_object('sales',fact->'current_sales_1c','through',report_day,'source_at',cutoff.source_message_at);
 end if;
 return jsonb_build_object('issue','missing_period_snapshot');
end;
$$;
revoke all on function public.crm_promotion_live_fact_v1(uuid) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.crm_promotions360_overview_v1(p_mode text DEFAULT 'active')
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor public.users%rowtype; result jsonb;
BEGIN
 SELECT * INTO actor FROM public.users WHERE id=(SELECT auth.uid());
 IF actor.id IS NULL OR actor.role NOT IN ('boss','manager')
 THEN RAISE EXCEPTION 'Доступ к акциям запрещён' USING errcode='42501'; END IF;
 IF p_mode NOT IN ('active','all','pending','completed','planned')
 THEN RAISE EXCEPTION 'Неверный фильтр акций' USING errcode='22023'; END IF;
 WITH
 source AS MATERIALIZED (
  SELECT value e FROM jsonb_array_elements(public.crm_promotions_effectiveness_v236203()) value
 ),
 allowed AS MATERIALIZED(
  SELECT p.*,s.e AS evidence
  FROM public.promotions p JOIN source s ON (s.e->>'promotion_id')=p.id::text
  WHERE (actor.role='boss' OR p.manager_name=actor.name)
 ),
 filtered AS MATERIALIZED(
  SELECT p.* FROM allowed p
  WHERE p_mode='all' OR
   (p_mode='active' AND p.status IN ('in_work','approved')
       AND current_date BETWEEN p.start_date AND p.end_date) OR
   (p_mode='pending' AND p.status IN ('draft_manager','pending_df','pending_dfs','waiting_manager')) OR
   (p_mode='completed' AND (p.status='completed' OR (p.end_date<current_date AND p.status='in_work'))) OR
   (p_mode='planned' AND p.start_date>current_date AND p.status NOT IN ('rejected','completed'))
 ),
 base AS(
  SELECT p.id,p.client_id,p.client_name,p.manager_name,p.title,p.goal,p.mechanics,
    p.status,p.start_date,p.end_date,
    coalesce(p.sales_plan,0) AS sales_plan,
    coalesce(p.requested_budget,0) AS requested_budget,
    p.budget_reserved,p.actual_spend,
    p.confirmed_sales,
    p.evidence->>'scope_mode' AS sku_scope,
    coalesce((p.evidence->>'item_count')::int,0) AS sku_count,
    p.evidence->>'data_quality' AS data_quality,
    case when live.data ? 'sales' then 'Отгрузки по артикулам акции по последнему срезу 1С'
         else p.evidence->>'sales_label' end AS sales_label,
    (live.data->>'through')::date AS snapshot_day,
    live.data->>'issue' AS verification_detail,
    p.evidence->>'client_match_mode' AS client_match_mode,
    (coalesce((p.evidence->>'sales_exact')::boolean,false) or live.data ? 'sales') AS source_exact,
    coalesce((p.evidence->>'manual_conflict')::boolean,false) AS manual_conflict,
    p.evidence->'calendar_month_breakdown' AS months,
    p.evidence->'items' AS items,
    p.evidence->>'sales_source' AS sales_source,
    p.evidence->>'financial_note' AS finance_note,
    p.evidence->>'baseline_comparable' AS comparable_text,
    p.evidence->'incremental_sales' AS incremental_sales,
    p.evidence->>'baseline_sales' AS baseline_sales,
    coalesce(live.data->>'sales',p.evidence->>'current_sales_1c') AS source_sales,
    coalesce((live.data->>'source_at')::timestamptz,
      (SELECT max(s.source_message_at) FROM public.promotion_sales_snapshots s WHERE s.promotion_id=p.id)) AS source_at,
    (SELECT count(*)::int FROM public.promotion_photos ph WHERE ph.promotion_id=p.id) AS photo_count,
    (SELECT count(*)::int FROM public.promotion_photos ph WHERE ph.promotion_id=p.id AND ph.approved IS NOT false) AS approved_photo_count,
    (SELECT count(*)::int FROM public.crm_promotion360_actions_v1 a WHERE a.promotion_id=p.id AND a.status<>'closed') AS open_actions,
    greatest(0,current_date-p.start_date) AS elapsed_days,
    greatest(0,p.end_date-current_date) AS remaining_days
  FROM filtered p
  LEFT JOIN LATERAL (
   SELECT case when p.evidence->>'data_quality'='preliminary_month'
     and p.evidence->>'client_match_mode'='client_id'
     and p.evidence->>'scope_mode'='exact_sku'
     and coalesce(p.evidence->>'manual_conflict','false')='false'
    then public.crm_promotion_live_fact_v1(p.id) else '{}'::jsonb end as data
  ) live ON true
 ),
 classified AS(
  SELECT base.*,
    (sku_scope='exact_sku' AND sku_count>0 AND client_match_mode='client_id'
     AND source_exact AND NOT manual_conflict AND source_sales IS NOT NULL
     AND source_at >= now()-interval '72 hours'
     AND data_quality NOT IN ('future','client_match_ambiguous')) AS confirmed_1c,
    CASE WHEN sku_scope<>'exact_sku' OR sku_count=0 THEN 'sku_missing'
         WHEN client_match_mode<>'client_id' THEN 'client_id_check'
         WHEN NOT source_exact OR manual_conflict THEN 'period_unverified'
         WHEN source_at IS NULL OR source_at<now()-interval '72 hours' THEN 'import_stale'
         ELSE 'confirmed' END AS verification,
    CASE WHEN current_date>end_date THEN 'expired'
         WHEN current_date<start_date THEN 'planned'
         WHEN status='in_work' THEN 'active'
         ELSE 'administrative' END AS time_status
  FROM base
 ),
 summarized AS(
  SELECT classified.*,
  CASE WHEN confirmed_1c THEN (source_sales)::numeric ELSE NULL END AS verified_sales,
  CASE WHEN confirmed_1c AND time_status='active'
    THEN coalesce(snapshot_day,least(end_date,(source_at at time zone 'Europe/Minsk')::date)) END AS sales_through,
  CASE WHEN confirmed_1c AND sales_plan>0 THEN round((source_sales)::numeric/sales_plan*100,1) ELSE NULL END AS completion_pct,
  CASE WHEN NOT confirmed_1c THEN 'Сверить 1С'
       WHEN (source_sales)::numeric=0 AND elapsed_days>=14 THEN 'День 14 · выяснить причину отсутствия отгрузок'
       WHEN (source_sales)::numeric=0 AND elapsed_days>=7 THEN 'День 7 · проверить запуск акции'
       WHEN remaining_days<=7 THEN 'Проверить прогноз перед завершением'
       ELSE 'Контроль по плану' END AS lera_action,
  -- Date-boundary snapshots and a comparable baseline are required.
  CASE WHEN confirmed_1c AND snapshot_day IS NULL AND comparable_text='true' AND
    incremental_sales IS NOT NULL THEN (incremental_sales)::numeric ELSE NULL END AS incremental_verified
  FROM classified
 )
 SELECT jsonb_build_object(
  'version','promotions360-uniai-v1',
  'enabled',coalesce((SELECT enabled FROM public.crm_promotion360_settings_v1 WHERE id='main'),false),
  'mode',p_mode,'as_of',current_date,'calculated_at',now(),
  'data_source','1C customer shipments by confirmed client_id and SKU; not retail sell-through',
  'total',count(*),
  'active',count(*) FILTER(WHERE time_status='active'),
  'plan_total',coalesce(sum(sales_plan),0),
  'requested_budget_total',coalesce(sum(requested_budget),0),
  'verified_sales_total',coalesce(sum(verified_sales),0),
  'verified_count',count(*) FILTER(WHERE confirmed_1c),
  'unverified_count',count(*) FILTER(WHERE NOT confirmed_1c),
  'action_count',coalesce(sum(open_actions),0),
  'rows',coalesce(jsonb_agg(
    to_jsonb(summarized) - 'confirmed_sales' - 'source_sales' - 'baseline_sales' - 'incremental_sales'
     || jsonb_build_object('historical_baseline',baseline_sales,'incremental_verified',incremental_verified,
      'financial_roi',null,'financial_roi_available',false)
    ORDER BY start_date DESC,title),'[]'::jsonb)
 ) INTO result FROM summarized;
 RETURN result;
END $$;
