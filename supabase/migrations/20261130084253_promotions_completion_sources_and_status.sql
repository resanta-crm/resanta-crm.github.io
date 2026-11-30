-- The effectiveness display can use a documented closing result while keeping 1C verification separate.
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
    public.crm_promotion_early_shipments_v1(p.id) AS early_shipments,
    p.required_photo_stages,
    nullif(btrim(p.manager_report),'') is not null AS manager_report_ready,
    array(select distinct ph.stage from public.promotion_photos ph
      where ph.promotion_id=p.id and ph.approved is not false) AS photo_stages,
    case when p.status='completed' and p.closed_at is not null and p.closed_by is not null
      and p.confirmed_sales is not null and coalesce(p.evidence->>'manual_conflict','false')='false' then p.confirmed_sales end AS recorded_close_sales,
    p.evidence->>'scope_mode' AS sku_scope,
    coalesce((p.evidence->>'item_count')::int,0) AS sku_count,
    p.evidence->>'data_quality' AS data_quality,
    case when live.data->>'source'='daily' then 'Отгрузки по дневным отчётам 1С за даты акции'
         when live.data ? 'sales' then 'Отгрузки по артикулам акции по последнему срезу 1С'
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
    (status IN ('in_work','completed') AND start_date<=current_date
     AND sku_scope='exact_sku' AND sku_count>0 AND client_match_mode='client_id'
     AND source_exact AND NOT manual_conflict AND source_sales IS NOT NULL
     AND source_at IS NOT NULL AND (end_date<current_date OR source_at>=now()-interval '72 hours')
     AND data_quality NOT IN ('future','client_match_ambiguous')) AS confirmed_1c,
    CASE WHEN status='rejected' THEN 'rejected'
         WHEN status NOT IN ('in_work','completed') OR start_date>current_date THEN 'not_started'
         WHEN sku_scope<>'exact_sku' OR sku_count=0 THEN 'sku_missing'
         WHEN client_match_mode<>'client_id' THEN 'client_id_check'
         WHEN manual_conflict THEN 'closing_conflict'
         WHEN NOT source_exact THEN 'period_unverified'
         WHEN source_at IS NULL OR (end_date>=current_date AND source_at<now()-interval '72 hours') THEN 'import_stale'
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
  CASE WHEN confirmed_1c THEN (source_sales)::numeric ELSE recorded_close_sales END AS completion_sales,
  CASE WHEN confirmed_1c THEN '1c' WHEN recorded_close_sales IS NOT NULL THEN 'closing_report' END AS completion_source,
  CASE WHEN sales_plan>0
    THEN round((CASE WHEN confirmed_1c THEN (source_sales)::numeric ELSE recorded_close_sales END)/sales_plan*100,6) END AS completion_pct,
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
    to_jsonb(summarized) - 'recorded_close_sales' - 'source_sales' - 'baseline_sales' - 'incremental_sales'
     || jsonb_build_object('historical_baseline',baseline_sales,'incremental_verified',incremental_verified,
      'financial_roi',null,'financial_roi_available',false)
    ORDER BY start_date DESC,title),'[]'::jsonb)
 ) INTO result FROM summarized;
 RETURN result;
END $$;
