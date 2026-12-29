-- Only the manager's assigned category. A cumulative 9M report cannot stand in for Q3.
create or replace function crm_private.vek_share_review_v1(p_month date,p_manager text,p_group text,p_sub text)
returns jsonb language sql stable set search_path='' as $$
 with mapping as (
 select case
  when p_group in ('Инструмент','Инструмент Ресанта') then 'Электроинструмент'
  when p_sub='Инструмент для обработки почвы' then null
  when p_group='Ручной инструмент' then 'Ручной инструмент'
  when p_sub='Водонагреватели' then 'Водонагреватель'
  when p_sub='Компрессоры Ресанта' then 'Компрессор'
  when p_sub in ('Конвекторы','Масляные радиаторы','Тепловентиляторы') then 'Обогреватель'
  when p_sub in ('Электрические триммеры','Бензиновые триммеры') then 'Триммер/бензокоса'
  when p_sub like 'Газонокосилки %' then 'Газонокосилка'
  when p_sub='Мойки высокого давления' then 'Мойка высокого давления'
  when p_sub='Стабилизаторы трехфазные' then 'Стабилизатор напряжения'
  when p_sub='САИ, САИПА, ИПР' then 'Сварочное оборудование'
 end category,date_trunc('quarter',p_month)::date q
 ), scope as (
 select a.category,m.q from mapping m join public.triovist_share_assignments_v1 a
 on a.category=m.category and lower(a.manager_email)=lower(p_manager)
 ), reports as (
 select c.category,c.period_end,c.source_label,s.q,
   case when c.market_usd>0 and sum(b.revenue_usd) filter(where lower(trim(b.brand)) in ('ресанта','huter','вихрь','eurolux')) between 0 and c.market_usd
   then 100*sum(b.revenue_usd) filter(where lower(trim(b.brand)) in ('ресанта','huter','вихрь','eurolux'))/c.market_usd end pct
 from scope s join public.triovist_share_categories_v1 c using(category)
 join public.triovist_share_brands_v1 b using(category,period_end)
 where c.period_end<(s.q+interval '3 months') and c.period_end<=(now() at time zone 'Europe/Minsk')::date
 group by c.category,c.period_end,c.source_label,c.market_usd,s.q
 ), facts as (
 select s.category,s.q,g.target_pp,
 (select pct from reports where period_end=s.q-1 and lower(source_label) ~ '(квартал|[[:digit:]] кв[.]|3 месяц)' and lower(source_label) !~ '(9 месяц|полугод|с начала года)') base,
 (select pct from reports where period_end=(s.q+interval '3 months')::date-1 and lower(source_label) ~ '(квартал|[[:digit:]] кв[.]|3 месяц)' and lower(source_label) !~ '(9 месяц|полугод|с начала года)') actual,
 (select pct from reports where period_end<s.q order by period_end desc limit 1) ref,
 (select source_label from reports where period_end<s.q order by period_end desc limit 1) source
 from scope s left join public.triovist_share_goals_v1 g on g.category=s.category and g.quarter=to_char(s.q,'YYYY-"Q"Q') and g.approved_at is not null
 )
 select jsonb_build_object('category',category,'quarter',to_char(q,'YYYY-"Q"Q'),'base',round(base,2),'reference',round(ref,2),
 'source',source,'target_pp',target_pp,'actual',round(actual,2),'growth_pp',round(actual-base,2),
 'goal_met',case when actual is not null and base is not null and target_pp is not null then actual-base>=target_pp end) from facts
$$;
revoke all on function crm_private.vek_share_review_v1(date,text,text,text) from public,anon,authenticated;

create or replace function crm_private.vek_task_review_v2(c jsonb,mgr text,created timestamptz,mon date)
returns jsonb language plpgsql stable set search_path='' as $$
declare
 cutoff timestamptz:=((mon+interval '1 month') at time zone 'Europe/Minsk')-interval '1 microsecond';
 historic boolean:=cutoff<now();
 evidence jsonb;
 review jsonb;
begin
 cutoff:=least(cutoff,now());
 -- Preserve the month-end snapshot, including its gaps. Reconstruct only missing cuts.
 evidence:=case when historic and (c->>'listing_month_end_at')::timestamptz=cutoff
   and jsonb_typeof(c->'listing_month_end_evidence')='object' then c->'listing_month_end_evidence'
   else crm_private.triovist_listing_snapshot_evidence_v1(c,mgr,cutoff,false) end;
 with samples as (
   select distinct on (x->>'sku') x->>'sku' sku,x,
    coalesce(nullif(trim(x->>'keyword'),''),c->'listing_baseline_evidence'->(x->>'sku')->>'keyword') keyword,
    coalesce(case when x->>'position_verified' is distinct from 'false' and x->>'position' ~ '^[0-9]+([.]0+)?$' then (x->>'position')::numeric::int end,
     (c->'listing_baseline_evidence'->(x->>'sku')->>'rank')::int) baseline,
    coalesce((c->'listing_baseline_evidence'->(x->>'sku')->>'outside_top60')::boolean,false) beyond
   from jsonb_array_elements(coalesce(c->'listing_samples','[]')||coalesce(c->'listing_supplemental_samples','[]')) with ordinality a(x,n)
   where nullif(trim(x->>'sku'),'') is not null order by x->>'sku',n
 ), measured as (
   select s.*,case when jsonb_typeof(c#>'{listing_goal_top30,target_skus}')='array'
    then exists(select from jsonb_array_elements(c#>'{listing_goal_top30,target_skus}') g where g->>'sku'=s.sku)
    else coalesce(baseline>30,false) or beyond end target,
    case when (evidence->sku->>'observed_at')::timestamptz between greatest(created,cutoff-interval '72 hours') and cutoff then evidence->sku end ev
   from samples s
 ), inventory as (
   select a.*, (ev->>'rank')::int pos,coalesce((ev->>'outside_top60')::boolean,false) outside60,
    case when ev is null then (
      select h.observed_at from public.triovist_21vek_top_snapshots h
      join public.triovist_21vek_top_runs r on r.id=h.run_id
      where lower(h.manager_email)=lower(mgr) and trim(h.sku)=trim(a.sku) and h.error_text is null
       and h.observed_at<=cutoff and r.status='complete' and r.finished_at<=cutoff
       and nullif(trim(a.keyword),'') is not null and replace(lower(trim(h.keyword)),'ё','е')=replace(lower(trim(a.keyword)),'ё','е')
       order by h.observed_at desc limit 1
    ) end last_seen
   from measured a
 ), scored as (
   select *,case when pos between 1 and 30 then 'in' when pos>30 or outside60 then 'out' else 'unknown' end outcome
   from inventory
 )
 select jsonb_build_object('target_position',30,'target_count',count(*) filter(where target),
  'completed',count(*) filter(where target and outcome='in'),
  'remaining',count(*) filter(where target and outcome='out'),
  'unmeasured',count(*) filter(where target and outcome='unknown'),
  'as_of',cutoff,'month_end',historic,
  'rows',coalesce(jsonb_agg(jsonb_build_object('sku',sku,'rank',pos,'target',target,'outside_top60',outside60,
   'baseline',baseline,'baseline_outside_top60',beyond,'observed_at',coalesce((ev->>'observed_at')::timestamptz,last_seen),
   'reason',case when outcome<>'unknown' then null
    when nullif(trim(keyword),'') is null then 'no_keyword'
    when last_seen is null and x->>'listing_state'='not_in_fresh_registry' then 'no_registry'
    when last_seen<created then 'before_task' when last_seen<cutoff-interval '72 hours' then 'stale'
    when last_seen is not null then 'unconfirmed' else 'no_snapshot' end) order by sku),'[]'::jsonb))
 into review from scored;
 return review;
end $$;
revoke all on function crm_private.vek_task_review_v2(jsonb,text,timestamptz,date) from public,anon,authenticated;

-- Keep the existing authenticated scope, sales, approval, events and audit trail.
do $migration$
declare d text; v text; a int; b int;
begin
 d:=pg_get_functiondef('public.triovist_tasks_get_dashboard_month_v23648(text,date)'::regprocedure);
 a:=strpos(d,'and t.director_closed_at is null and t.closed_at is null');
 b:=strpos(d,'else null end as listing_top30_progress,');
 if a=0 or b<=a or strpos(substr(d,a,b-a),'crm_private.triovist_top30_progress_v1')=0 then raise exception 'Unexpected task dashboard'; end if;
 d:=left(d,a-1)||$patch$then crm_private.vek_task_review_v2(t.commercial_context,t.manager_email,t.created_at,t.period_month)
        else null end as listing_top30_progress,
      case when t.generator_version='uni-brainstorm-subgroup-v2' then
        crm_private.vek_share_review_v1(t.period_month,t.manager_email,t.group_name,t.commercial_context->>'subgroup')
        else null end as listing_market_share,$patch$||substr(d,b+length('else null end as listing_top30_progress,'));
 execute d;
 v:=pg_get_functiondef('public.triovist_ai_brainstorm_verify_v20261105(uuid,text)'::regprocedure);
 a:=strpos(v,'v_goal:=crm_private.triovist_top30_progress_v1(');
 b:=strpos(v,'IF NOT v_listing_done THEN');
 if a=0 or b<=a or strpos(substr(v,a,b-a),'v_listing_done:=')=0 then raise exception 'Unexpected listing verification'; end if;
 v:=left(v,a-1)||$patch$v_goal:=crm_private.vek_task_review_v2(t.commercial_context,t.manager_email,t.created_at,t.period_month);
 IF coalesce((v_goal->>'unmeasured')::int,0)>0 OR coalesce((v_goal->>'target_count')::int,0)=0 THEN
   RAISE EXCEPTION 'Требуется проверка листинга: нет подтверждённой цели или замера. Оценка менеджеру не выставлена.' USING ERRCODE='22023';
 END IF;
 v_listing_done:=(v_goal->>'remaining')::int=0;
 $patch$||substr(v,b);
 execute v;
end $migration$;
