-- Commercial planning reads the same dated evidence for manager plans and 21vek tasks.
-- The partner stock loader already retains the original columns in match_note.
create function crm_private.triovist_plan_task_basis_v1(
  p_previous numeric, p_last_year numeric, p_factor numeric, p_previous_factor numeric
) returns numeric language sql immutable strict set search_path='' as $$
  select case
    when p_factor < 1 and p_factor < p_previous_factor and p_previous > p_last_year
      then greatest(p_last_year,p_previous*p_factor/nullif(p_previous_factor,0))
    else p_previous
  end
$$;
revoke all on function crm_private.triovist_plan_task_basis_v1(numeric,numeric,numeric,numeric)
  from public,anon,authenticated;

create view crm_private.triovist_partner_planning_stock_v1 as
with report as (
  select max(snapshot_date) as day,timezone('Europe/Minsk',now())::date as today
  from public.triovist_partner_stock
  where snapshot_date<=timezone('Europe/Minsk',now())::date
), latest as materialized (
  select distinct on (btrim(p.sku)) btrim(p.sku) as sku,
    case when p.match_note is json object then p.match_note::jsonb end as raw
  from report r join public.triovist_partner_stock p on p.snapshot_date=r.day
  where r.day>=r.today-10 and not coalesce(p.excluded,false)
    and nullif(btrim(p.sku),'') is not null and btrim(p.sku)!~'^900(/|$)'
  order by btrim(p.sku),p.imported_at desc nulls last,p.row_key
)
select l.sku,greatest((l.raw->>'free_now')::numeric,0) as free_now,
  greatest((l.raw->>'in_transit')::numeric,0) as in_transit,
  case when jsonb_typeof(l.raw->'sales_3m')='number' then greatest((l.raw->>'sales_3m')::numeric,0) end as sold_90
from latest l
where l.raw->>'truth_version'='v23.5.5'
  and jsonb_typeof(l.raw->'free_now')='number' and jsonb_typeof(l.raw->'in_transit')='number';
revoke all on crm_private.triovist_partner_planning_stock_v1 from public,anon,authenticated;

create function crm_private.triovist_planning_evidence_v1(p_month date,p_by_subgroup boolean)
returns table(group_name text,subgroup text,evidence jsonb)
language sql stable set search_path='' as $$
with dates as materialized (
  select least((p_month-interval '1 month')::date,
               (date_trunc('month',timezone('Europe/Minsk',now()))-interval '1 month')::date) as last_closed,
    (p_month-interval '1 year')::date as same_month,
    timezone('Europe/Minsk',now())::date as today
), sources as materialized (
  select d.*,
    exists(select 1 from public.triovist_sales_imports where month=d.last_closed) as has_previous,
    exists(select 1 from public.triovist_sales_imports where month=d.same_month) as has_last_year,
    (select max(report_date) from public.stock_balances where warehouse='Витебск' and report_date<=d.today) as vitebsk_date,
    (select max(snapshot_date) from public.triovist_chekhov_stock where snapshot_date<=d.today) as supplier_date,
    (select profile from public.triovist_seasonality_profiles order by updated_at desc limit 1) as season_profile
  from dates d
), assignments as materialized (
  select distinct g.group_name,public.triovist_norm(g.group_name) as group_key
  from public.triovist_group_assignments g
  where g.active and lower(trim(g.group_name))<>'услуги'
    and lower(g.manager_email) in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
), monthly as materialized (
  select a.group_name,case when p_by_subgroup then nullif(btrim(s.subgroup),'') end as subgroup,
    coalesce(sum(s.revenue) filter(where s.month=q.last_closed),0) as previous_revenue,
    coalesce(sum(s.revenue) filter(where s.month=q.same_month),0) as last_year_revenue,
    coalesce(sum(s.qty) filter(where s.month=q.last_closed),0) as previous_qty
  from sources q join public.triovist_sales_resolved_cache s on s.month in (q.last_closed,q.same_month)
  join assignments a on a.group_key=public.triovist_norm(s.assigned_group)
  where nullif(btrim(s.sku),'') is not null and btrim(s.sku)!~'^900(/|$)'
  group by 1,2
), catalog as materialized (
  select distinct on (btrim(s.sku)) btrim(s.sku) as sku,a.group_name,
    case when p_by_subgroup then nullif(btrim(s.subgroup),'') end as subgroup
  from sources q join public.triovist_sales_resolved_cache s on s.month<=q.last_closed
  join assignments a on a.group_key=public.triovist_norm(s.assigned_group)
  where nullif(btrim(s.sku),'') is not null and btrim(s.sku)!~'^900(/|$)'
  order by btrim(s.sku),s.month desc,s.source_id desc
), shipped as materialized (
  select btrim(s.sku) as sku,greatest(sum(s.qty),0) as units
  from sources q join public.triovist_sales_resolved_cache s on s.month=q.last_closed
  join catalog c on c.sku=btrim(s.sku)
  group by 1
), vitebsk as (
  select btrim(s.sku) as sku,sum(greatest(coalesce(s.qty_avail,0),0)) as available
  from sources q join public.stock_balances s on s.report_date=q.vitebsk_date
  where s.warehouse='Витебск' and q.vitebsk_date>=q.today-10
  group by 1
), suppliers as (
  select btrim(s.sku) as sku,s.qty_stock as chekhov,s.qty_nearby as technomir,
    case when s.qty_total>1000 and s.qty_total=coalesce(s.qty_stock,0)+coalesce(s.qty_nearby,0)
      then s.qty_total else 0 end as eligible
  from sources q join public.triovist_chekhov_stock s on s.snapshot_date=q.supplier_date
  where q.supplier_date>=q.today-10
), stock as materialized (
  select c.group_name,c.subgroup,count(*) as sku_count,count(p.sku) as partner_skus,
    sum(p.free_now) as partner_free,sum(p.in_transit) as partner_in_transit,
    sum(p.free_now+p.in_transit) as partner_available,sum(p.sold_90) as partner_sold_90,
    sum(v.available) as vitebsk_qty,sum(x.chekhov) as chekhov_qty,sum(x.technomir) as technomir_qty,
    sum(x.eligible) as eligible_supplier_qty,
    sum(greatest(sh.units-(p.free_now+p.in_transit),0)) filter(where sh.units>0 and p.sku is not null) as needed,
    sum(least(greatest(sh.units-(p.free_now+p.in_transit),0),coalesce(v.available,0)+coalesce(x.eligible,0)))
      filter(where sh.units>0 and p.sku is not null) as replenishable
  from catalog c left join crm_private.triovist_partner_planning_stock_v1 p using(sku) left join vitebsk v using(sku)
  left join suppliers x using(sku) left join shipped sh using(sku)
  group by 1,2
), dimensions as (
  select a.group_name,null::text as subgroup from assignments a where not p_by_subgroup
  union select m.group_name,m.subgroup from monthly m
  union select x.group_name,x.subgroup from stock x
), metrics as (
  select dim.group_name,dim.subgroup,q.*,
    case when q.has_previous then coalesce(m.previous_revenue,0) end as previous_revenue,
    case when q.has_last_year then coalesce(m.last_year_revenue,0) end as last_year_revenue,
    case when q.has_previous then coalesce(m.previous_qty,0) end as previous_qty,
    x.sku_count,x.partner_skus,x.partner_free,x.partner_in_transit,x.partner_available,x.partner_sold_90,
    case when q.vitebsk_date>=q.today-10 then coalesce(x.vitebsk_qty,0) end as vitebsk_qty,
    case when q.supplier_date>=q.today-10 then coalesce(x.chekhov_qty,0) end as chekhov_qty,
    case when q.supplier_date>=q.today-10 then coalesce(x.technomir_qty,0) end as technomir_qty,
    case when q.supplier_date>=q.today-10 then coalesce(x.eligible_supplier_qty,0) end as eligible_supplier_qty,
    x.needed,x.replenishable
  from dimensions dim cross join sources q
  left join monthly m on m.group_name=dim.group_name and m.subgroup is not distinct from dim.subgroup
  left join stock x on x.group_name=dim.group_name and x.subgroup is not distinct from dim.subgroup
  where not p_by_subgroup or dim.subgroup is not null
), ranked as (
  select m.*,
    coalesce(sum(greatest(m.previous_revenue,0)) over w_own,0)
      /nullif(sum(greatest(m.previous_revenue,0)) over(),0) as own_prior_share,
    coalesce(sum(m.partner_sold_90) over w_partner,0)
      /nullif(sum(m.partner_sold_90) over(),0) as partner_prior_share
  from metrics m
  window w_own as (order by greatest(m.previous_revenue,0) desc,m.group_name,m.subgroup
                    rows between unbounded preceding and 1 preceding),
    w_partner as (order by m.partner_sold_90 desc nulls last,m.group_name,m.subgroup
                    rows between unbounded preceding and 1 preceding)
)
select r.group_name,r.subgroup,jsonb_build_object(
  'previous_month',to_char(r.last_closed,'YYYY-MM'),'last_year_month',to_char(r.same_month,'YYYY-MM'),
  'previous_revenue',round(r.previous_revenue,2),'last_year_revenue',round(r.last_year_revenue,2),
  'previous_qty',r.previous_qty,
  'season_factor',season.target_factor,'previous_season_factor',season.previous_factor,'season_level',season.level,
  'abc_ours',case when r.previous_revenue is null then null
    when r.previous_revenue<=0 then 'C' when r.own_prior_share<0.80 then 'A'
    when r.own_prior_share<0.95 then 'B' else 'C' end,
  'abc_client',case when r.partner_sold_90 is null then null
    when r.partner_sold_90<=0 then 'C' when r.partner_prior_share<0.80 then 'A'
    when r.partner_prior_share<0.95 then 'B' else 'C' end,
  'partner_sold_90',r.partner_sold_90,
  'sku_count',r.sku_count,'partner_skus',r.partner_skus,
  'partner_free',r.partner_free,'partner_in_transit',r.partner_in_transit,'partner_available',r.partner_available,
  'partner_stock_months',case when r.previous_qty>0 then round(r.partner_available/r.previous_qty,2) end,
  'vitebsk_qty',r.vitebsk_qty,'chekhov_qty',r.chekhov_qty,'technomir_qty',r.technomir_qty,
  'eligible_supplier_qty',r.eligible_supplier_qty,
  'need_units',r.needed,'replenishable_units',r.replenishable,
  'action',case
    when r.partner_available is null then 'Сверить файл остатков 21vek для этой категории.'
    when season.target_factor<1 and r.previous_qty>0 and r.partner_available>=r.previous_qty
      then 'В слабый сезон проверить оборачиваемость запаса и листинг ходовых SKU.'
    when r.needed>0 and r.replenishable>=r.needed then 'Согласовать пополнение SKU с запасом ниже темпа прошлого месяца.'
    when r.needed>0 then 'Сверить дефицит по SKU и согласовать доступные партии.'
    else 'Проверить цены, позиции и оборачиваемость по основным SKU.'
  end
)
from ranked r
left join lateral (
  select level,(entry->'factors'->>(extract(month from p_month)::int-1))::numeric as target_factor,
    (entry->'factors'->>(extract(month from r.last_closed)::int-1))::numeric as previous_factor
  from (values
    (1,'подгруппа',r.season_profile->'levels'->'subgroup'->
      trim(regexp_replace(replace(lower(r.subgroup),'ё','е'),'[^a-zа-я0-9]+',' ','g'))),
    (2,'группа',r.season_profile->'levels'->'category'->
      trim(regexp_replace(replace(lower(r.group_name),'ё','е'),'[^a-zа-я0-9]+',' ','g')))
  ) choices(priority,level,entry)
  where coalesce((entry->>'active_months')::int,0)>=12
    and (entry->'observations'->>(extract(month from p_month)::int-1))::int>=1
    and (entry->'observations'->>(extract(month from r.last_closed)::int-1))::int>=1
  order by priority limit 1
) season on true
$$;
revoke all on function crm_private.triovist_planning_evidence_v1(date,boolean) from public,anon,authenticated;

create or replace function public.triovist_ai_demand_preview_v20261105(
  p_month date default date_trunc('month',current_date)::date
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_actor text := lower(coalesce(auth.jwt()->>'email',''));
  v_full boolean := public.triovist_is_boss();
  v_member boolean := public.triovist_is_member();
  v_today date := timezone('Europe/Minsk',now())::date;
  v_previous date;
  v_last_year date;
  v_result jsonb;
begin
  if auth.uid() is null or not (coalesce(v_full,false) or coalesce(v_member,false)) then
    raise exception 'Нет доступа к планированию Триовиста' using errcode='42501';
  end if;
  if p_month is null or p_month<>date_trunc('month',p_month)::date
     or p_month<date '2024-01-01' or p_month>(date_trunc('month',v_today)+interval '3 months')::date then
    raise exception 'Недопустимый месяц расчёта' using errcode='22007';
  end if;
  v_previous:=least((p_month-interval '1 month')::date,
    (date_trunc('month',v_today)-interval '1 month')::date);
  v_last_year:=(p_month-interval '1 year')::date;
  with sources as (
    select exists(select 1 from public.triovist_sales_imports where month=v_last_year) has_last_year,
           exists(select 1 from public.triovist_sales_imports where month=v_previous) has_previous,
           (select max(snapshot_date) from public.triovist_partner_stock where snapshot_date<=v_today) partner_date,
           (select max(report_date) from public.stock_balances where warehouse='Витебск' and report_date<=v_today) vitebsk_date,
           (select max(snapshot_date) from public.triovist_chekhov_stock where snapshot_date<=v_today) supplier_date
  ), assigned as (
    select distinct g.group_name,g.manager_name,lower(g.manager_email) as manager_email
    from public.triovist_group_assignments g
    where g.active and lower(trim(g.group_name))<>'услуги'
      and lower(g.manager_email) in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
      and (v_full or lower(g.manager_email)=v_actor)
  ), grouped as materialized (
    select a.*,e.evidence,(e.evidence->>'last_year_revenue')::numeric as last_year,
      (e.evidence->>'previous_revenue')::numeric as previous_month
    from assigned a join crm_private.triovist_planning_evidence_v1(p_month,false) e using(group_name)
  ), managers as (
    select manager_email,manager_name,sum(last_year) last_year,sum(previous_month) previous_month,
      round(sum(last_year)*1.25,2) proposed,count(*) group_count
    from grouped group by manager_email,manager_name
  )
  select jsonb_build_object(
    'version','uni-demand-20261201-v2','month',to_char(p_month,'YYYY-MM'),
    'policy',jsonb_build_object('revision','sales-planning-25-v1','growth',0.25,'supplier_threshold',1000),
    'sources',(select jsonb_build_object(
      'history_complete',has_last_year and has_previous,'last_year_imported',has_last_year,'baseline_imported',has_previous,
      'last_year_month',to_char(v_last_year,'YYYY-MM'),'baseline_month',to_char(v_previous,'YYYY-MM'),
      'partner_date',partner_date,'vitebsk_date',vitebsk_date,'chekhov_date',supplier_date
    ) from sources),
    'groups',coalesce((select jsonb_agg(jsonb_build_object(
      'manager_email',manager_email,'manager_name',manager_name,'group',group_name,
      'last_year',last_year,'previous_month',previous_month,'proposed',round(last_year*1.25,2),
      'planning',evidence
    ) order by manager_name,
      case when (evidence->>'season_factor')::numeric<1 then 1 else 0 end,
      least(coalesce(evidence->>'abc_ours','Z'),coalesce(evidence->>'abc_client','Z')),
      (evidence->>'replenishable_units')::numeric desc nulls last,last_year desc nulls last,group_name)
      from grouped),'[]'::jsonb),
    'managers',coalesce((select jsonb_agg(jsonb_build_object(
      'email',manager_email,'name',manager_name,'last_year',last_year,
      'previous_month',previous_month,'suggested',proposed,'total_groups',group_count
    ) order by manager_name) from managers),'[]'::jsonb)
  ) into v_result;
  return v_result;
end
$$;

-- Brainstorm listing: show current verified positions, prior exact positions and actual missing reasons.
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
    ORDER BY CASE WHEN s.current_position>60 THEN 0 WHEN s.current_position IS NULL THEN 1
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
  FROM sku_examples WHERE order_no<=24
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

-- Manual target override: optional note, automatic trace, Payushin-only approval
CREATE OR REPLACE FUNCTION public.triovist_ai_brainstorm_approve_v20261105(p_month date, p_manager_email text, p_group text, p_subgroup text, p_target_revenue numeric, p_listing_text text, p_task_note text DEFAULT NULL::text, p_title text DEFAULT NULL::text, p_due_date date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog', 'pg_temp'
AS $function$
DECLARE
 a record;
 v_month date:=date_trunc('month',coalesce(p_month,current_date))::date;
 v_manager text:=lower(trim(coalesce(p_manager_email,'')));
 v_group text:=trim(coalesce(p_group,''));
 v_subgroup text:=trim(coalesce(p_subgroup,''));
 v_listing text:=trim(coalesce(p_listing_text,''));
 v_note text:=trim(coalesce(p_task_note,''));
 v_title text:=trim(coalesce(p_title,''));
 v_due date:=coalesce(p_due_date,(date_trunc('month',current_date)+interval '1 month - 1 day')::date);
 v_preview jsonb;v_candidate jsonb;v_id uuid;v_key text;
 v_existing integer;v_context jsonb;v_actions jsonb;v_task jsonb;
BEGIN
 SELECT * INTO a FROM public.triovist_content_actor();
 IF auth.uid() IS NULL OR a.actor_email IS DISTINCT FROM 'payushin_ar@resanta.ru'
    OR a.actor_role IS DISTINCT FROM 'boss' THEN
  RAISE EXCEPTION 'Утверждение задач ИИ доступно исключительно Паюшину'
   USING ERRCODE='42501';
 END IF;
 IF p_month IS NULL OR p_month<>v_month OR v_month<>date_trunc('month',current_date)::date THEN
  RAISE EXCEPTION 'Задачи мозгового штурма создаются только в текущем месяце'
   USING ERRCODE='22007';
 END IF;
 IF v_manager NOT IN ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
  OR length(v_group) NOT BETWEEN 2 AND 150 OR length(v_subgroup) NOT BETWEEN 2 AND 200
  OR v_group ~ '^[0-9]*900(/|$)' OR v_subgroup ~ '^[0-9]*900(/|$)' THEN
  RAISE EXCEPTION 'Недопустимая товарная группа или менеджер'
   USING ERRCODE='22023';
 END IF;
 IF p_target_revenue IS NULL OR p_target_revenue<=0 OR p_target_revenue>100000000
    OR length(v_listing) NOT BETWEEN 15 AND 1800 OR length(v_note)>2000
    OR length(v_title)>350 OR v_due<current_date
    OR v_due>(v_month+interval '1 month - 1 day')::date THEN
  RAISE EXCEPTION 'Проверьте сумму, текст листинга и срок задачи'
   USING ERRCODE='22023';
 END IF;
 -- Advisory lock protects both capacity and subgroup uniqueness under concurrent clicks.
 PERFORM pg_advisory_xact_lock(hashtext('brainstorm-v2|all|'||v_manager||'|'||to_char(v_month,'YYYY-MM')));
 SELECT count(*) INTO v_existing
 FROM public.triovist_ai_tasks
 WHERE manager_email=v_manager AND period_month=v_month
   AND status NOT IN ('cancelled','not_relevant');
 IF v_existing>=30 THEN
  RAISE EXCEPTION 'Лимит 30 действующих задач на менеджера в месяц достигнут'
   USING ERRCODE='22023';
 END IF;
 SELECT public.triovist_ai_brainstorm_preview_v20261105(v_month,v_manager)
 INTO v_preview;
 IF coalesce((v_preview->'quality'->>'complete')::boolean,false) IS NOT TRUE THEN
  RAISE EXCEPTION 'Сравнимые месяцы продаж не загружены, нельзя утверждать цель'
   USING ERRCODE='22023';
 END IF;
 IF (v_preview->'quality'->>'partner_date')::date<current_date-interval '10 days'
   OR (v_preview->'quality'->>'vitebsk_date')::date<current_date-interval '10 days' THEN
  RAISE EXCEPTION 'Остатки 21vek или Витебска устарели, обновите выгрузки'
   USING ERRCODE='22023';
 END IF;
 SELECT value INTO v_candidate
 FROM jsonb_array_elements(v_preview->'proposals') value
 WHERE lower(value->>'manager_email')=v_manager
   AND public.triovist_norm(value->>'group')=public.triovist_norm(v_group)
   AND public.triovist_norm(value->>'subgroup')=public.triovist_norm(v_subgroup)
 LIMIT 1;
 IF v_candidate IS NULL OR coalesce((v_candidate->>'loss')::numeric,0)<=0 THEN
  RAISE EXCEPTION 'Подгруппа не подтверждена как падающая в текущем анализе'
   USING ERRCODE='22023';
 END IF;
 IF EXISTS(
  SELECT 1 FROM public.triovist_ai_tasks t
  WHERE t.manager_email=v_manager AND t.period_month=v_month
    AND t.status NOT IN ('cancelled','not_relevant')
    AND public.triovist_norm(t.group_name)=public.triovist_norm(v_group)
    AND public.triovist_norm(t.commercial_context->>'subgroup')=public.triovist_norm(v_subgroup)
 ) THEN
  RAISE EXCEPTION 'Задача на эту подгруппу уже существует'
   USING ERRCODE='23505';
 END IF;
 v_key:='brainstorm-v2|'||to_char(v_month,'YYYY-MM')||'|'||v_manager||'|'||
   md5(public.triovist_norm(v_group)||'|'||public.triovist_norm(v_subgroup));
 IF EXISTS(SELECT 1 FROM public.triovist_ai_tasks WHERE task_key=v_key) THEN
  RAISE EXCEPTION 'Это предложение уже было утверждено в данном месяце'
   USING ERRCODE='23505';
 END IF;
 -- The director can explicitly approve a new target without typing a second note.
 -- Preserve an automatic audit explanation if the optional note is blank.
 IF (
     (v_candidate->>'suggested_target') IS NULL
     OR (v_candidate->>'suggested_target')::numeric<=0
     OR p_target_revenue>(v_candidate->>'suggested_target')::numeric*1.5
   ) AND v_note='' THEN
   v_note:='Ручная цель руководителя: рекомендация ИИ '||
     coalesce(v_candidate->>'suggested_target','не рассчитана')||
     ' BYN, лично утверждено '||to_char(p_target_revenue,'FM999999990D00')||
     ' BYN. Дополнительное пояснение не указано.';
 END IF;
 IF v_title='' THEN v_title:=to_char(v_month,'MM.YYYY')||' · '||v_subgroup||' · восстановление объёма и листинга';END IF;
 v_actions:=coalesce((
  SELECT jsonb_agg(jsonb_build_object('sku',x->>'sku',
   'current_position',x->'position',
   'action_code','review_listing',
   'action_label',CASE WHEN x->'position'='null'::jsonb
     THEN 'Проверить текущую позицию, не считать выпадением из TOP-60'
     WHEN (x->>'position')::numeric>60
     THEN 'Проверить, почему ниже TOP-60, и подготовить корректирующие действия'
     ELSE 'Проверить динамику позиции и качество карточки' END,
   'mandatory_for_subgroup_close',false))
  FROM jsonb_array_elements(coalesce(v_candidate->'listing_skus','[]'::jsonb)) x
 ),'[]'::jsonb);
 v_context:=jsonb_build_object(
  'logic_version','uni-brainstorm-subgroup-v2',
  'task_scope','subgroup','parent_group',v_group,'subgroup',v_subgroup,
  'manager_email',v_manager,'period',to_char(v_month,'YYYY-MM'),
  'sales_period',v_preview->'timeframe',
  'sales_last_year_ytd',v_candidate->'sales_previous_year',
  'sales_current_ytd',v_candidate->'sales_current_year',
  'sales_change_pct',v_candidate->'change_pct',
  'sales_loss',v_candidate->'loss',
  'sales_analog_last_year',v_candidate->'analogous_month_last_year',
  'sales_previous_month',v_candidate->'previous_month_revenue',
  'sales_previous_month_basis',v_candidate->'previous_basis',
  'planning_policy',v_preview->'policy_revision',
  'planning',v_candidate->'planning',
  'recommended_target',v_candidate->'suggested_target',
  'target_revenue',p_target_revenue,
  'target_source',CASE WHEN p_target_revenue=coalesce((v_candidate->>'suggested_target')::numeric,-1)
   THEN 'monthly_average_plus_25pct' ELSE 'leader_manual' END,
  'partner_free',v_candidate->'partner_free',
  'vitebsk_qty',v_candidate->'vitebsk_qty',
  'chekhov_reference',v_candidate->'chekhov_reference',
  'listing_problem_count',coalesce((v_candidate->>'outside_top60')::integer,0)
   +coalesce((v_candidate->>'rank_unknown')::integer,0)
   +coalesce((v_candidate->>'card_issues')::integer,0),
  'listing_verified_count',v_candidate->'positions_known',
  'listing_outside_top60',v_candidate->'outside_top60',
  'listing_unknown',v_candidate->'rank_unknown',
  'listing_actions',v_actions,
  'listing_text',v_listing,'listing_review_required',true,
  'listing_samples',v_candidate->'listing_skus',
  'revenue_goal_is_leader_approved',true,
  'rank_not_guaranteed',true,
  'auto_created',false,
  'leader_actor',a.actor_email
 );
 INSERT INTO public.triovist_ai_tasks(
  manager_email,manager_name,task_key,task_type,group_name,title,task_text,
  basis,expected_result,criteria,next_step,base_priority,priority_score,
  priority_label,status,approval_required,ai_generated,ai_state,due_date,
  created_by,commercial_context,candidate_key,generator_version,reason_code,
  period_month,baseline_revenue,target_revenue,task_snapshot
 ) VALUES (
  v_manager,v_candidate->>'manager_name',v_key,'listing',
  v_group,v_title,
  '1. Объём: восстановить продажи подгруппы '||v_subgroup||' до утверждённой цели '||
  to_char(p_target_revenue,'FM999999990D00')||' BYN за '||to_char(v_month,'MM.YYYY')||
  '. 2. Листинг: '||v_listing||
  CASE WHEN v_note<>'' THEN ' Дополнительное указание: '||v_note ELSE '' END,
  'Сравнимый период год к году: '||coalesce(v_candidate->>'sales_previous_year','—')||
  ' → '||coalesce(v_candidate->>'sales_current_year','—')||' BYN, изменение '||
  coalesce(v_candidate->>'change_pct','—')||
  '%. Предыдущий месяц: '||coalesce(v_candidate->>'previous_month_revenue','—')||
  ' BYN. Аналогичный месяц прошлого года: '||coalesce(v_candidate->>'analogous_month_last_year','—')||
  ' BYN. '||coalesce(v_candidate->>'target_note',''),
  'Достичь утверждённого объёма и документировать проверку листинга. Место в выдаче не гарантируется.',
  'Объём по подгруппе ≥ '||to_char(p_target_revenue,'FM999999990D00')||
  ' BYN; листинг: зафиксировать фактические позиции, карточки, наличие и действия. '||
  'Неизвестная позиция не считается подтверждённым выпадением из TOP-60.',
  'Менеджер принимает задачу после утверждения руководителем, представляет результат и подтверждения.',
  80,80,'высокий','pending_approval',true,true,'generated',
  v_due,a.actor_email,v_context,v_key,'uni-brainstorm-subgroup-v2',
  'year_over_year_subgroup_decline',v_month,
  coalesce((v_candidate->>'analogous_month_last_year')::numeric,0),
  p_target_revenue,
  jsonb_build_object('version','uni-brainstorm-subgroup-v2','month',v_month,
    'group',v_group,'subgroup',v_subgroup,
    'manager_email',v_manager,'baseline',v_candidate->'sales_previous_year',
    'current',v_candidate->'sales_current_year',
    'listing',v_candidate->'listing_skus','planning_policy',v_preview->'policy_revision',
    'planning',v_candidate->'planning','recommended_target',v_candidate->'suggested_target')
 ) RETURNING id INTO v_id;
 -- One explicit leader approval and audit event, atomic with task insertion.
 SELECT public.triovist_tasks_action(v_id,'approve','{}'::jsonb) INTO v_task;
 IF v_task IS NULL OR v_task->>'status'<>'new' THEN
  RAISE EXCEPTION 'Утверждение задачи не завершилось'
   USING ERRCODE='P0001';
 END IF;
 RETURN jsonb_build_object('ok',true,'approved',true,'task_id',v_id,
   'status','new','manager_email',v_manager,'subgroup',v_subgroup,
   'target_revenue',p_target_revenue);
END;
$function$
;
