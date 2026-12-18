-- Top-30 goal for the approved subgroup tasks. Historic source snapshots remain intact.
create or replace function crm_private.triovist_top30_progress_v1(p_context jsonb,p_manager text,p_created timestamptz)
returns jsonb language sql stable set search_path='' as $$
  with samples as (
    select distinct on (x->>'sku') x->>'sku' sku,x->>'keyword' keyword,
      case when x->>'position' ~ '^[0-9]+([.]0+)?$' then (x->>'position')::numeric::int end baseline
    from jsonb_array_elements(coalesce(p_context->'listing_samples','[]'::jsonb)||
       coalesce(p_context->'listing_supplemental_samples','[]'::jsonb)) with ordinality as a(x,n)
    where nullif(x->>'sku','') is not null order by x->>'sku',n
  ), matches as (
    select s.*,r.current_position,r.current_exact,r.current_observed_at,r.current_error,r.current_label,r.matches
    from samples s left join lateral (
      select m.current_position,m.current_exact,m.current_observed_at,m.current_error,m.current_label,count(*) over() matches
      from public.triovist_21vek_position_metrics_v236351 m
      where lower(m.manager_email)=lower(p_manager) and m.sku=s.sku
        and (nullif(s.keyword,'') is null or replace(lower(trim(m.keyword)),'ё','е')=replace(lower(trim(s.keyword)),'ё','е'))
      order by m.current_observed_at desc nulls last limit 1
    ) r on true
  ), observed as (
    select *,case when matches=1 and current_exact and current_error is null
      and current_position>0 and current_observed_at>=greatest(p_created,now()-interval '72 hours')
      then current_position end as rank,
      case when matches=1 and current_error is null and current_label='>60'
        and current_observed_at>=greatest(p_created,now()-interval '72 hours') then true else false end as beyond
    from matches
  ), result as (
    select *, (coalesce(baseline>30,false) or coalesce(rank>30,false) or beyond) as target
    from observed
  )
  select jsonb_build_object('target_position',30,'target_count',count(*) filter(where target),
    'completed',count(*) filter(where target and rank between 1 and 30),
    'remaining',count(*) filter(where target and (rank is null or rank>30)),
    'rows',coalesce(jsonb_agg(jsonb_build_object('sku',sku,'rank',rank,'outside_top60',beyond,
      'observed_at',current_observed_at,'target',target,'baseline',baseline) order by sku),'[]'::jsonb))
  from result
$$;
revoke all on function crm_private.triovist_top30_progress_v1(jsonb,text,timestamptz) from public,anon,authenticated;

create or replace function crm_private.triovist_top30_task_goal_v1()
returns trigger language plpgsql set search_path='' as $$
declare
  c jsonb:=coalesce(new.commercial_context,'{}'::jsonb);
  goal jsonb;
  listing text;
  previous text;
  standard text:='Задача по листингу: вывести выделенные SKU в ТОП-30 выдачи 21vek (место 1–30). Для артикулов без подтверждённой позиции выяснить наличие и позицию, затем проработать выход в ТОП-30. Подтвердить результат свежим снимком парсера и отчётом.';
begin
  if new.generator_version is distinct from 'uni-brainstorm-subgroup-v2' or c ? 'listing_goal_top30' then return new; end if;
  select jsonb_build_object('target_position',30,'sample_count',count(*),
    'outside_top30',count(*) filter(where pos>30),'in_top30',count(*) filter(where pos between 1 and 30),
    'unconfirmed',count(*) filter(where pos is null),
    'target_skus',coalesce(jsonb_agg(jsonb_build_object('sku',x->>'sku','position',pos,'keyword',x->>'keyword') order by pos desc,x->>'sku') filter(where pos>30),'[]'::jsonb))
  into goal
  from (
    select distinct on (x->>'sku') x,case when x->>'position' ~ '^[0-9]+([.]0+)?$' then (x->>'position')::numeric::int end pos
    from jsonb_array_elements(coalesce(c->'listing_samples','[]'::jsonb)||
      coalesce(c->'listing_supplemental_samples','[]'::jsonb)) with ordinality as a(x,n)
    where nullif(x->>'sku','') is not null order by x->>'sku',n
  ) s;
  previous:=coalesce(c->>'listing_text','');
  listing:=standard;
  if previous<>'' and previous not like 'Проверить листинг подгруппы %'
      and previous not like 'Задача по листингу:%' then
    listing:=listing||' Указание руководителя: '||previous;
  end if;
  c:=c||jsonb_build_object('listing_goal_top30',goal,'listing_text',listing,
    'listing_before_top30',jsonb_build_object('listing_text',previous,'task_text',new.task_text,
      'expected_result',new.expected_result,'criteria',new.criteria,'listing_actions',c->'listing_actions'),
    'listing_actions',coalesce((select jsonb_agg(jsonb_build_object('sku',x->>'sku','current_position',x->'position',
      'keyword',x->>'keyword','target_position',30,'action_code','reach_top30',
      'action_label','Вывести в ТОП-30','mandatory_for_subgroup_close',true))
      from jsonb_array_elements(goal->'target_skus') x),'[]'::jsonb));
  new.commercial_context:=c;
  if previous<>'' and strpos(coalesce(new.task_text,''),previous)>0 then
    new.task_text:=replace(new.task_text,previous,listing);
  else
    new.task_text:=coalesce(new.task_text,'')||' '||listing;
  end if;
  new.expected_result:='Достичь утверждённого объёма и вывести выделенные SKU в ТОП-30. Подтвердить позиции по снимку парсера.';
  new.criteria:='Объём по подгруппе ≥ '||coalesce(new.target_revenue::text,'—')||' BYN; листинг: подтверждённое место 1–30 по целевым SKU, отчёт руководителю.';
  return new;
end;
$$;
revoke all on function crm_private.triovist_top30_task_goal_v1() from public,anon,authenticated;
create trigger triovist_top30_task_goal_v1
before insert or update of commercial_context on public.triovist_ai_tasks
for each row execute function crm_private.triovist_top30_task_goal_v1();

-- Recover omitted SKU membership from the exact sales-period scope. Require the
-- original SKU count and all saved members to match before supplementing.
with t as (select id,period_month,manager_email,group_name,commercial_context c,created_at,(substring(commercial_context->>'listing_text' from 'SKU ([0-9]+)'))::int total from public.triovist_ai_tasks where period_month in ('2026-11-01','2026-12-01') and (substring(commercial_context->>'listing_text' from 'SKU ([0-9]+)'))::int>jsonb_array_length(commercial_context->'listing_samples')), members as (select distinct t.id,s.sku from t join public.triovist_sales_resolved_cache s on public.triovist_norm(s.assigned_group)=public.triovist_norm(t.group_name) and public.triovist_norm(s.subgroup)=public.triovist_norm(t.c->>'subgroup') and ((s.month between (t.c->'sales_period'->>'current_start')::date and (t.c->'sales_period'->>'current_end')::date) or (s.month between (t.c->'sales_period'->>'last_year_start')::date and (t.c->'sales_period'->>'last_year_end')::date) or s.month=(t.c->'sales_period'->>'same_month_last_year')::date) where trim(s.sku) !~ '^900(/|$)'), sample as (select t.id,x->>'sku' sku from t cross join lateral jsonb_array_elements(t.c->'listing_samples') x) , valid as (
 select t.id from t where (select count(*) from members m where m.id=t.id)=t.total
 and not exists(select 1 from sample s where s.id=t.id and not exists(select 1 from members m where m.id=t.id and m.sku=s.sku))
), missing as (
 select t.id,t.period_month,m.sku,t.manager_email,t.created_at
 from t join valid v on v.id=t.id join members m on m.id=t.id
 where not exists(select 1 from sample s where s.id=m.id and s.sku=m.sku)
), ranked as (
 select m.*,r.position,r.position_exact,r.error_text,r.keyword,r.product_url,r.observed_at
 from missing m left join lateral (
 select h.position,h.position_exact,h.error_text,h.keyword,h.product_url,h.observed_at
 from public.triovist_21vek_top_snapshots h
 where lower(h.manager_email)=lower(m.manager_email) and h.sku=m.sku
 and h.observed_at<=m.created_at and h.observed_at>=m.created_at-interval '72 hours'
 order by h.observed_at desc,h.id desc limit 1
 ) r on true
), extra as (
 select id,jsonb_agg(jsonb_build_object('sku',sku,'keyword',keyword,'product_url',product_url,
  'position',case when position_exact and error_text is null and position>0 then position else null end,
  'position_verified',coalesce(position_exact and error_text is null and position>0,false),
  'position_last_seen',observed_at,'source','historical_parser_reconstruction') order by sku) samples
 from ranked group by id
)
update public.triovist_ai_tasks t
set commercial_context=t.commercial_context||jsonb_build_object('listing_supplemental_samples',e.samples)
from extra e where e.id=t.id and not (t.commercial_context ? 'listing_goal_top30');

update public.triovist_ai_tasks
set commercial_context=commercial_context
where generator_version='uni-brainstorm-subgroup-v2'
and period_month in ('2026-11-01','2026-12-01')
and not (commercial_context ? 'listing_goal_top30');

CREATE OR REPLACE FUNCTION public.triovist_ai_brainstorm_preview_v20261105(p_month date DEFAULT (date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone))::date, p_manager_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
DECLARE
 v_actor record;
 v_month date:=date_trunc('month',coalesce(p_month,current_date))::date;
 v_manager text:=nullif(lower(trim(coalesce(p_manager_email,''))),'');
 v_result jsonb;
BEGIN
 SELECT * INTO v_actor FROM public.triovist_content_actor();
 IF auth.uid() IS NULL OR v_actor.actor_email IS DISTINCT FROM 'payushin_ar@resanta.ru'
   OR v_actor.actor_role IS DISTINCT FROM 'boss' THEN
  RAISE EXCEPTION 'Мозговой штурм ИИ доступен только директору филиальной сети'
   USING ERRCODE='42501';
 END IF;
 IF p_month IS NULL OR p_month<>v_month OR v_month<date '2025-01-01'
    OR v_month>date_trunc('month',current_date)::date THEN
  RAISE EXCEPTION 'Неверный месяц мозгового штурма' USING ERRCODE='22007';
 END IF;
 IF v_manager IS NOT NULL AND v_manager NOT IN
   ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru') THEN
  RAISE EXCEPTION 'Менеджер не закреплён за Триовистом' USING ERRCODE='22023';
 END IF;
 WITH
 bounds AS (
  SELECT v_month AS mon, (v_month-interval '1 day')::date AS closed_until,
   date_trunc('year',v_month-interval '1 day')::date AS current_from,
   (v_month-interval '1 year')::date AS target_prev_year
 ), periods AS (
  SELECT b.*,(b.current_from-interval '1 year')::date AS previous_from,
    (b.closed_until-interval '1 year')::date AS previous_until,
    (v_month-interval '1 month')::date AS baseline_month,
    extract(month from b.closed_until)::int AS expected_months
  FROM bounds b
 ), quality AS (
  SELECT r.*,
  (SELECT count(distinct i.month) FROM public.triovist_sales_imports i
    WHERE i.month BETWEEN r.current_from AND r.closed_until) AS months_current,
  (SELECT count(distinct i.month) FROM public.triovist_sales_imports i
    WHERE i.month BETWEEN r.previous_from AND r.previous_until) AS months_last_year,
  EXISTS(SELECT 1 FROM public.triovist_sales_imports i WHERE i.month=r.baseline_month) AS baseline_imported,
  EXISTS(SELECT 1 FROM public.triovist_sales_imports i WHERE i.month=r.target_prev_year) AS analogous_imported,
  (SELECT max(snapshot_date) FROM public.triovist_partner_stock) partner_date,
  (SELECT max(report_date) FROM public.stock_balances WHERE warehouse='Витебск') vitebsk_date,
  (SELECT max(snapshot_date) FROM public.triovist_chekhov_stock) chekhov_date
  FROM periods r
 ), assignment AS (
  SELECT g.manager_email,g.manager_name,g.group_name,public.triovist_norm(g.group_name) gn
  FROM public.triovist_group_assignments g
  WHERE g.active AND lower(g.manager_email) IN ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
    AND (v_manager IS NULL OR lower(g.manager_email)=v_manager)
    AND lower(trim(g.group_name))<>'услуги'
 ), annual AS (
  SELECT a.manager_email,a.manager_name,a.group_name,s.subgroup,
    round(coalesce(sum(s.revenue) FILTER (WHERE s.month BETWEEN q.previous_from AND q.previous_until),0),2) sales_last_year,
    round(coalesce(sum(s.revenue) FILTER (WHERE s.month BETWEEN q.current_from AND q.closed_until),0),2) sales_current,
    round(coalesce(sum(s.revenue) FILTER (WHERE s.month=q.target_prev_year),0),2) analogous_month_last_year,
    round(coalesce(sum(s.revenue) FILTER (WHERE s.month=q.baseline_month),0),2) previous_month_revenue
  FROM assignment a CROSS JOIN quality q
  JOIN public.triovist_sales_resolved_cache s
    ON public.triovist_norm(s.assigned_group)=a.gn
   AND ((s.month BETWEEN q.current_from AND q.closed_until)
     OR (s.month BETWEEN q.previous_from AND q.previous_until)
     OR s.month=q.target_prev_year)
  WHERE nullif(trim(s.subgroup),'') IS NOT NULL
    AND nullif(trim(s.sku),'') IS NOT NULL
    AND trim(s.sku) !~ '^900(/|$)'
    AND coalesce(s.category,'') !~ '^900(/|$)'
  GROUP BY a.manager_email,a.manager_name,a.group_name,s.subgroup
 ), lost AS (
  SELECT x.*,round(x.sales_last_year-x.sales_current,2) lost_revenue,
    round(100*(x.sales_current-x.sales_last_year)/nullif(x.sales_last_year,0),1) change_pct,
    row_number() OVER (
      PARTITION BY x.manager_email ORDER BY x.sales_last_year-x.sales_current DESC,
        x.sales_last_year DESC,x.group_name,x.subgroup
    ) AS loss_rank
  FROM annual x WHERE x.sales_last_year>0 AND x.sales_current<x.sales_last_year
 ), sku_groups AS (
  SELECT DISTINCT s.sku,a.manager_email,a.group_name,s.subgroup
  FROM assignment a CROSS JOIN quality q
  JOIN public.triovist_sales_resolved_cache s
    ON public.triovist_norm(s.assigned_group)=a.gn
   AND ((s.month BETWEEN q.current_from AND q.closed_until)
     OR (s.month BETWEEN q.previous_from AND q.previous_until)
     OR s.month=q.target_prev_year)
  WHERE trim(s.sku) !~ '^900(/|$)' AND nullif(trim(s.subgroup),'') IS NOT NULL
 ), planning AS MATERIALIZED (
  SELECT * FROM crm_private.triovist_planning_evidence_v1(v_month,true)
 ), partner AS (
  SELECT sku,free_now+in_transit AS available
  FROM crm_private.triovist_partner_planning_stock_v1
 ), vitebsk AS (
  SELECT sku,round(sum(greatest(coalesce(qty_avail,0),0)),2) qty
  FROM public.stock_balances
  WHERE warehouse='Витебск' AND report_date=(SELECT vitebsk_date FROM quality)
    AND trim(sku) !~ '^900(/|$)'
  GROUP BY sku
 ), chekhov AS (
  SELECT sku,round(sum(greatest(coalesce(qty_total,0),0)),2) qty
  FROM public.triovist_chekhov_stock
  WHERE snapshot_date=(SELECT chekhov_date FROM quality) AND trim(sku) !~ '^900(/|$)'
  GROUP BY sku
 ), registry AS (
  SELECT DISTINCT ON(lower(manager_email),sku)
    lower(manager_email) manager_email,sku,listing_position,
    registry_completed_at,registry_snapshot_date,in_stock,
    description_present,photo_count,keyword,product_url
  FROM public.triovist_21vek_registry_v236214
  WHERE sku IS NOT NULL
  ORDER BY lower(manager_email),sku,
    registry_completed_at DESC NULLS LAST, registry_snapshot_date DESC NULLS LAST
 ), fresh_position AS (
  SELECT DISTINCT ON(lower(manager_email),sku)
    lower(manager_email) manager_email,sku,position,position_exact,observed_at
  FROM public.triovist_21vek_top_current
  WHERE sku IS NOT NULL AND observed_at>=now()-interval '72 hours'
  ORDER BY lower(manager_email),sku,observed_at DESC NULLS LAST
 ), sku_status AS (
  SELECT x.*,pa.available AS partner_qty,
    coalesce(vi.qty,0) vitebsk_qty,coalesce(ch.qty,0) chekhov_qty,
    CASE
     WHEN fp.position_exact AND fp.position>0 THEN fp.position::numeric
     WHEN re.registry_snapshot_date>=current_date-3
       AND re.listing_position>0 THEN re.listing_position
     ELSE NULL END AS current_position,
    (re.sku IS NOT NULL) AS registered,
    re.in_stock,re.description_present,re.photo_count,re.keyword,re.product_url,
    hx.position last_exact_position,hx.observed_at last_exact_seen,
    coalesce(fp.observed_at,re.registry_completed_at) observed_at
  FROM sku_groups x LEFT JOIN partner pa ON pa.sku=x.sku
   LEFT JOIN vitebsk vi ON vi.sku=x.sku
   LEFT JOIN chekhov ch ON ch.sku=x.sku
   LEFT JOIN registry re ON re.manager_email=lower(x.manager_email) AND re.sku=x.sku
   LEFT JOIN fresh_position fp ON fp.manager_email=lower(x.manager_email) AND fp.sku=x.sku
   LEFT JOIN LATERAL (
     SELECT h.position,h.observed_at FROM public.triovist_21vek_top_snapshots h
     WHERE lower(h.manager_email)=lower(x.manager_email)
       AND trim(h.sku)=x.sku
       AND h.error_text IS NULL AND h.position_exact=true AND h.position>0
     ORDER BY h.observed_at DESC LIMIT 1
   ) hx ON true
 ), stock_listing AS (
  SELECT s.manager_email,s.group_name,s.subgroup,
   count(*)::int AS sku_count,
   count(*) FILTER (WHERE s.registered)::int AS registered_sku,
   count(*) FILTER (WHERE s.current_position IS NOT NULL)::int AS positions_known,
   count(*) FILTER (WHERE s.current_position>60)::int AS outside_top60,
   count(*) FILTER (WHERE s.current_position IS NULL)::int AS rank_unknown,
   count(*) FILTER (WHERE s.in_stock IS FALSE OR s.description_present IS FALSE
                       OR coalesce(s.photo_count,0)=0)::int AS card_issues,
   count(*) FILTER (WHERE s.partner_qty<=0)::int AS unavailable_sku
  FROM sku_status s GROUP BY s.manager_email,s.group_name,s.subgroup
 ), sku_examples AS (
  SELECT s.*,
   row_number() OVER(PARTITION BY s.manager_email,s.group_name,s.subgroup
    ORDER BY CASE WHEN s.current_position>30 THEN 0 WHEN s.current_position IS NULL THEN 1
                  WHEN s.in_stock IS FALSE THEN 2 ELSE 3 END,s.sku) AS order_no
  FROM sku_status s
 ), examples AS (
  SELECT manager_email,group_name,subgroup,
   jsonb_agg(jsonb_build_object('sku',sku,'position',current_position,
     'stock_21vek',partner_qty,'stock_vitebsk',vitebsk_qty,
     'card_problem',in_stock IS FALSE OR description_present IS FALSE OR coalesce(photo_count,0)=0,
     'position_verified',current_position IS NOT NULL,
     'position_last_exact',last_exact_position,
     'position_last_seen',last_exact_seen,
     'keyword',keyword,'product_url',product_url,
     'registered',registered,'card_in_stock',in_stock,
     'listing_state',CASE
       WHEN current_position IS NOT NULL THEN 'current_confirmed'
       WHEN NOT registered THEN 'not_in_fresh_registry'
       WHEN in_stock IS FALSE THEN 'out_of_stock'
       ELSE 'not_confirmed_in_search' END
   ) ORDER BY order_no) AS items
  FROM sku_examples
  GROUP BY manager_email,group_name,subgroup
 ), existing AS (
  SELECT l.manager_email,l.group_name,l.subgroup,
   exists(SELECT 1 FROM public.triovist_ai_tasks t
     WHERE t.manager_email=l.manager_email AND t.period_month=v_month
       AND t.status NOT IN ('cancelled','not_relevant')
       AND public.triovist_norm(t.group_name)=public.triovist_norm(l.group_name)
       AND public.triovist_norm(t.commercial_context->>'subgroup')=public.triovist_norm(l.subgroup)
    ) AS already_assigned
  FROM lost l
 ), eligible AS (
  SELECT l.*,coalesce(st.sku_count,0) sku_count,
   e.evidence AS planning,
   coalesce(st.registered_sku,0) registered_sku,
   coalesce(st.positions_known,0) positions_known,
   coalesce(st.outside_top60,0) outside_top60,
   coalesce(st.rank_unknown,0) rank_unknown,
   coalesce(st.card_issues,0) card_issues,
   coalesce(st.unavailable_sku,0) unavailable_sku,
   coalesce(ex.already_assigned,false) already_assigned,
   coalesce(exs.items,'[]'::jsonb) examples
  FROM lost l LEFT JOIN stock_listing st
    ON st.manager_email=l.manager_email AND st.group_name=l.group_name AND st.subgroup=l.subgroup
  LEFT JOIN planning e ON e.group_name=l.group_name AND e.subgroup=btrim(l.subgroup)
  LEFT JOIN existing ex
    ON ex.manager_email=l.manager_email AND ex.group_name=l.group_name AND ex.subgroup=l.subgroup
  LEFT JOIN examples exs
    ON exs.manager_email=l.manager_email AND exs.group_name=l.group_name AND exs.subgroup=l.subgroup
 ), target_basis AS (
  SELECT e.*,coalesce(crm_private.triovist_plan_task_basis_v1(
    greatest(e.previous_month_revenue,0),greatest(e.analogous_month_last_year,0),
    (e.planning->>'season_factor')::numeric,
    (e.planning->>'previous_season_factor')::numeric
  ),greatest(e.previous_month_revenue,0)) AS planned_previous_basis
  FROM eligible e WHERE NOT e.already_assigned
 ), pick AS (
  SELECT e.*,nullif(round((e.planned_previous_basis+greatest(e.analogous_month_last_year,0))/2*1.25,2),0) AS proposed_volume,
    row_number() OVER(PARTITION BY e.manager_email
      ORDER BY CASE WHEN e.planning->>'season_factor' IS NULL THEN 2
                    WHEN (e.planning->>'season_factor')::numeric<1 THEN 1 ELSE 0 END,
        CASE WHEN coalesce((e.planning->>'replenishable_units')::numeric,0)>0
                    OR coalesce((e.planning->>'partner_available')::numeric,0)>0 THEN 0 ELSE 1 END,
        least(coalesce(e.planning->>'abc_ours','Z'),coalesce(e.planning->>'abc_client','Z')),
        greatest(coalesce(e.planning->>'abc_ours','Z'),coalesce(e.planning->>'abc_client','Z')),
        e.lost_revenue DESC,e.sales_last_year DESC,e.group_name,e.subgroup) selected_rank
  FROM target_basis e
 ), ready AS (
  SELECT * FROM pick WHERE selected_rank<=30
    AND (SELECT months_current>=expected_months AND months_last_year>=expected_months
      AND baseline_imported AND analogous_imported FROM quality)
 )
 SELECT jsonb_build_object(
  'version','uni-brainstorm-subgroup-v3','policy_revision','sales-planning-25-v1',
  'month',to_char(v_month,'YYYY-MM'),
  'timeframe',(SELECT jsonb_build_object('current_start',current_from,'current_end',closed_until,
    'last_year_start',previous_from,'last_year_end',previous_until,
    'same_month_last_year',target_prev_year,'baseline_month',baseline_month) FROM quality),
  'quality',(SELECT jsonb_build_object('complete',
    months_current>=expected_months AND months_last_year>=expected_months AND baseline_imported AND analogous_imported,
    'baseline_imported',baseline_imported,'analogous_imported',analogous_imported,
    'expected_months',expected_months,'current_import_months',months_current,
    'prior_year_import_months',months_last_year,
    'partner_date',partner_date,'vitebsk_date',vitebsk_date,'chekhov_date',chekhov_date,
    'transit_note','Запас 21vek считается из исходных колонок «Свободно» и «В пути». Общий остаток Чехова и Техномира учитывается для SKU свыше 1000 шт.') FROM quality),
  'managers',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'email',m.manager_email,'name',m.manager_name,
    'declining_subgroups',(SELECT count(*) FROM lost l WHERE l.manager_email=m.manager_email),
    'offered',(SELECT count(*) FROM ready r WHERE r.manager_email=m.manager_email),
    'active_tasks',(SELECT count(*) FROM public.triovist_ai_tasks t
      WHERE t.manager_email=m.manager_email AND t.period_month=v_month
        AND t.status NOT IN ('cancelled','not_relevant')),
    'max_tasks',30
   ) ORDER BY m.manager_name)
   FROM (SELECT DISTINCT manager_email,manager_name FROM assignment) m),'[]'::jsonb),
  'proposals',coalesce((SELECT jsonb_agg(jsonb_build_object(
    'manager_email',x.manager_email,'manager_name',x.manager_name,
    'group',x.group_name,'subgroup',x.subgroup,
    'sales_previous_year',x.sales_last_year,'sales_current_year',x.sales_current,
    'loss',x.lost_revenue,'change_pct',x.change_pct,
    'analogous_month_last_year',x.analogous_month_last_year,
    'suggested_target',x.proposed_volume,
    'previous_month_revenue',x.previous_month_revenue,'previous_basis',round(x.planned_previous_basis,2),
    'planning',x.planning,
    'sku_count',x.sku_count,'partner_free',x.planning->'partner_free',
    'vitebsk_qty',x.planning->'vitebsk_qty','chekhov_reference',x.planning->'chekhov_qty',
    'registered_sku',x.registered_sku,'positions_known',x.positions_known,
    'outside_top60',x.outside_top60,'rank_unknown',x.rank_unknown,
    'card_issues',x.card_issues,'unavailable_sku',x.unavailable_sku,
    'listing_skus',x.examples,
    'priority_rank',x.selected_rank,
    'stock_warning',coalesce(x.planning->>'action','Сверить остатки по подгруппе.'),
    'target_note',CASE
      WHEN x.proposed_volume IS NULL THEN 'Оба месяца без положительного оборота. Цель задаёт руководитель.'
      WHEN x.planned_previous_basis<greatest(x.previous_month_revenue,0)
        THEN 'В слабый сезон оборот предыдущего месяца приведён к спросу целевого месяца. Среднее двух баз × 1,25.'
      ELSE 'Среднее оборота предыдущего месяца и аналогичного месяца прошлого года × 1,25.'
    END,
    'listing_note','Проверить позиции и карточки выбранных SKU; неизвестная позиция не означает подтверждённое выпадение из TOP-60'
   ) ORDER BY x.manager_name,x.selected_rank)
   FROM ready x),'[]'::jsonb)
 ) INTO v_result;
 RETURN v_result;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.triovist_tasks_get_dashboard_month_v23648(p_manager_email text, p_month date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a record;
  v_filter text:=lower(trim(coalesce(p_manager_email,'')));
  v_month date:=date_trunc('month',coalesce(p_month,current_date))::date;
  v_tasks jsonb;
  v_summary jsonb;
  v_groups jsonb;
  v_managers jsonb;
begin
  select * into a from public.triovist_content_actor();
  if a.actor_email is null then raise exception 'Пользователь не найден'; end if;

  if a.actor_role='boss' and a.actor_email in ('payushin_ar@resanta.ru','sidarovich_kn@resanta.ru') then
    if v_filter not in ('','aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru') then
      raise exception 'Некорректный менеджер';
    end if;
  elsif a.actor_scope='triovist' and a.actor_email in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru') then
    v_filter:=a.actor_email;
  else
    raise exception 'Нет доступа к задачам 21vek';
  end if;

  with filtered_tasks as materialized (
    select t.*
    from public.triovist_ai_tasks t
    where t.period_month=v_month
      and (v_filter='' or t.manager_email=v_filter)
  ),
  item_agg as materialized (
    select
      ti.task_id,
      jsonb_agg(
        jsonb_build_object(
          'id',ti.id,
          'card_key',ti.card_key,
          'issue_type',ti.issue_type,
          'issue_title',ti.issue_title,
          'sku',ti.sku,
          'donor_article',ti.donor_article,
          'product_name',ti.product_name,
          'product_url',ti.product_url,
          'baseline_value',ti.baseline_value,
          'target_value',ti.target_value,
          'current_value',ti.current_value,
          'item_status',ti.item_status,
          'verified_at',ti.verified_at
        )
        order by
          case ti.item_status when 'open' then 0 when 'missing' then 1 when 'verified' then 2 else 3 end,
          ti.product_name,ti.sku,ti.issue_title
      ) items,
      count(*)::integer item_count,
      count(*) filter(where ti.item_status='verified')::integer verified_item_count
    from public.triovist_ai_task_items ti
    join filtered_tasks ft on ft.id=ti.task_id
    group by ti.task_id
  )
  select coalesce(jsonb_agg(to_jsonb(x) order by
    case x.status
      when 'pending_approval' then 0
      when 'in_progress' then 1
      when 'accepted' then 2
      when 'waiting_21vek' then 3
      when 'awaiting_check' then 4
      when 'partial' then 5
      when 'overdue' then 6
      when 'new' then 7
      when 'verified' then 8
      when 'not_achieved' then 9
      when 'not_relevant' then 10
      when 'cancelled' then 11
      else 12 end,
    x.priority_score desc,x.due_date,x.manager_name,x.group_name),'[]'::jsonb)
  into v_tasks
  from (
    select
      t.*,
      case when t.generator_version='uni-brainstorm-subgroup-v2'
        and t.director_closed_at is null and t.closed_at is null
        and t.status not in ('verified','cancelled','not_relevant','not_achieved')
        then crm_private.triovist_top30_progress_v1(t.commercial_context,t.manager_email,t.created_at)
        else null end as listing_top30_progress,
      coalesce(ia.items,'[]'::jsonb) as items,
      coalesce(ia.item_count,0) as item_count,
      coalesce(ia.verified_item_count,0) as verified_item_count
    from filtered_tasks t
    left join item_agg ia on ia.task_id=t.id
  ) x;

  select jsonb_build_object(
    'total',count(*),
    'pending_approval',count(*) filter(where status='pending_approval'),
    'active',count(*) filter(where status in ('new','accepted','in_progress','waiting_21vek','awaiting_check')),
    'partial',count(*) filter(where status='partial'),
    'overdue',count(*) filter(where status='overdue'),
    'not_achieved',count(*) filter(where status='not_achieved'),
    'verified',count(*) filter(where status='verified'),
    'cancelled',count(*) filter(where status='cancelled'),
    'not_relevant',count(*) filter(where status='not_relevant'),
    'ai_pending',count(*) filter(where ai_state<>'generated' and status not in ('verified','cancelled','not_relevant'))
  )
  into v_summary
  from public.triovist_ai_tasks
  where period_month=v_month
    and (v_filter='' or manager_email=v_filter);

  select coalesce(jsonb_agg(to_jsonb(g) order by g.manager_name,g.group_name),'[]'::jsonb)
  into v_groups
  from (
    select
      manager_email,manager_name,group_name,
      count(*)::integer as tasks_total,
      count(*) filter(where status in ('pending_approval','new','accepted','in_progress','waiting_21vek','awaiting_check','partial','overdue'))::integer as active_tasks,
      count(*) filter(where status='verified')::integer as verified_tasks,
      count(*) filter(where status='not_achieved')::integer as not_achieved_tasks
    from public.triovist_ai_tasks
    where period_month=v_month
      and (v_filter='' or manager_email=v_filter)
    group by manager_email,manager_name,group_name
  ) g;

  select coalesce(jsonb_agg(to_jsonb(m) order by m.manager_name),'[]'::jsonb)
  into v_managers
  from (
    select
      x.manager_email,x.manager_name,
      count(t.id)::integer as total_tasks,
      count(t.id) filter(where t.status in ('pending_approval','new','accepted','in_progress','waiting_21vek','awaiting_check','partial','overdue'))::integer as active_tasks,
      count(t.id) filter(where t.status='verified')::integer as verified_tasks,
      count(t.id) filter(where t.status='overdue')::integer as overdue_tasks,
      count(t.id) filter(where t.status='not_achieved')::integer as not_achieved_tasks,
      count(t.id) filter(where t.status='pending_approval')::integer as pending_tasks
    from (values
      ('aleksandrenko_av@resanta.ru','Александренко'),
      ('krishtal_na@resanta.ru','Кришталь')
    ) as x(manager_email,manager_name)
    left join public.triovist_ai_tasks t
      on t.manager_email=x.manager_email
     and t.period_month=v_month
    where v_filter='' or x.manager_email=v_filter
    group by x.manager_email,x.manager_name
  ) m;

  return jsonb_build_object(
    'tasks',v_tasks,
    'summary',coalesce(v_summary,'{}'::jsonb),
    'groups',v_groups,
    'managers',v_managers,
    'period_month',v_month,
    'generated_at',now()
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.triovist_ai_brainstorm_verify_v20261105(p_task_id uuid, p_comment text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
DECLARE
 a record;t public.triovist_ai_tasks%rowtype;
 v_comment text:=trim(coalesce(p_comment,''));v_actual numeric;v_ratio numeric;
 v_old text;v_new text;v_event jsonb;v_after_end boolean; v_goal jsonb; v_listing_done boolean;
BEGIN
 SELECT * INTO a FROM public.triovist_content_actor();
 IF auth.uid() IS NULL OR a.actor_email IS DISTINCT FROM 'payushin_ar@resanta.ru'
   OR a.actor_role IS DISTINCT FROM 'boss' THEN
   RAISE EXCEPTION 'Проверка результатов ИИ доступна только Паюшину'
    USING ERRCODE='42501';
 END IF;
 IF length(v_comment) NOT BETWEEN 15 AND 1800 THEN
   RAISE EXCEPTION 'Укажите содержательный итог проверки листинга'
    USING ERRCODE='22023';
 END IF;
 SELECT * INTO t FROM public.triovist_ai_tasks WHERE id=p_task_id FOR UPDATE;
 IF NOT FOUND OR t.generator_version<>'uni-brainstorm-subgroup-v2' THEN
  RAISE EXCEPTION 'Задача мозгового штурма не найдена' USING ERRCODE='22023';
 END IF;
 IF t.director_closed_at IS NOT NULL OR t.closed_at IS NOT NULL THEN
  RAISE EXCEPTION 'Задача уже закрыта' USING ERRCODE='22023';
 END IF;
 IF t.status NOT IN ('awaiting_check','in_progress','partial','not_achieved')
    OR t.submitted_at IS NULL
    OR length(trim(coalesce(t.manager_comment,'')))<10 THEN
  RAISE EXCEPTION 'Сначала менеджер должен направить отчёт по листингу на проверку'
   USING ERRCODE='22023';
 END IF;
 SELECT round(coalesce(sum(s.revenue),0),2) INTO v_actual
 FROM public.triovist_sales_resolved_cache s
 WHERE s.month=t.period_month
   AND public.triovist_norm(s.assigned_group)=public.triovist_norm(t.group_name)
   AND public.triovist_norm(s.subgroup)=public.triovist_norm(t.commercial_context->>'subgroup')
   AND trim(s.sku) !~ '^900(/|$)';
 IF t.target_revenue IS NULL OR t.target_revenue<=0 THEN
  RAISE EXCEPTION 'У задачи отсутствует утверждённая денежная цель' USING ERRCODE='22023';
 END IF;
 v_ratio:=round(greatest(0,least(100,v_actual/t.target_revenue*100)),2);
 v_old:=t.status;v_after_end:=current_date>t.due_date;
 v_goal:=crm_private.triovist_top30_progress_v1(t.commercial_context,t.manager_email,t.created_at);
 v_listing_done:=coalesce((v_goal->>'remaining')::int,0)=0;
 IF NOT v_listing_done THEN
  RAISE EXCEPTION 'Цель ТОП-30 не подтверждена по % SKU. Откройте позиции по задаче.',v_goal->>'remaining' USING ERRCODE='22023';
 END IF;
 v_new:=CASE
  WHEN v_actual>=t.target_revenue THEN 'verified'
  WHEN v_after_end THEN 'partial'
  ELSE 'in_progress' END;
 UPDATE public.triovist_ai_tasks
 SET status=v_new,result_revenue=v_actual,result_ratio=v_ratio,
  result_checked_at=now(),result_source='Продажи 21vek по подгруппе + ручная проверка листинга руководителем',
  result_summary='Объём: факт '||to_char(v_actual,'FM999999990D00')||
   ' BYN при цели '||to_char(t.target_revenue,'FM999999990D00')||
   ' BYN. Листинг: проверено Паюшиным. '||v_comment,
  commercial_context=coalesce(commercial_context,'{}'::jsonb)||jsonb_build_object(
   'listing_verified_by',a.actor_email,
   'listing_verified_at',now(),
   'listing_review_comment',v_comment,
   'sales_progress_pct',v_ratio,
   'sales_last_verified',now(),
   'listing_evidence_checked',true,
   'full_completion_requires_volume_and_listing',true),
  leader_comment=v_comment,
  verified_at=CASE WHEN v_new='verified' THEN now() ELSE NULL END,
  closed_at=CASE WHEN v_after_end AND v_new IN ('verified','partial','not_achieved')
   THEN now() ELSE NULL END,updated_at=now()
 WHERE id=t.id;
 v_event:=jsonb_build_object('actual',v_actual,'target',t.target_revenue,
    'listing_approved_by',a.actor_email,'submitted_at',t.submitted_at,
    'completion_rule','volume + confirmed top-30 + leader review','top30_progress',v_goal);
 INSERT INTO public.triovist_ai_task_events(
  task_id,event_type,old_status,new_status,comment,payload,actor_email,actor_name
 ) VALUES(t.id,'brainstorm_listing_result_verified',v_old,v_new,v_comment,v_event,
   a.actor_email,a.actor_name);
 RETURN jsonb_build_object('ok',true,'status',v_new,'actual',v_actual,
  'target',t.target_revenue,'listing_verified',true,'sales_pct',v_ratio,
  'fully_completed',v_new='verified');
END;
$function$
;

