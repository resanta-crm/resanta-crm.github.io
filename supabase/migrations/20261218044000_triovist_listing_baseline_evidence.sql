-- Preserve the completed parser's TOP-60 boundary as evidence when no exact
-- position was returned. Use the actual observation before the task was set.
create or replace function crm_private.triovist_listing_snapshot_evidence_v1(p_context jsonb,p_manager text,p_created timestamptz,p_missing_only boolean)
returns jsonb language sql stable set search_path='' as $$
  with samples as (
    select distinct on (x->>'sku') x->>'sku' sku, coalesce(nullif(x->>'keyword',''),p_context->'listing_baseline_evidence'->(x->>'sku')->>'keyword') keyword,x->>'position' position
    from jsonb_array_elements(coalesce(p_context->'listing_samples','[]'::jsonb)||
      coalesce(p_context->'listing_supplemental_samples','[]'::jsonb)) with ordinality as a(x,n)
    where nullif(x->>'sku','') is not null order by x->>'sku',n
  ), evidence as (
    select s.sku,r.id,r.keyword,r.position,r.position_exact,r.top60,r.observed_at
    from samples s
    join lateral (
      select matched.*,count(*) over() keyword_count
      from (
        select distinct on (replace(lower(trim(h.keyword)),'ё','е'))
          h.id,h.keyword,h.position,h.position_exact,h.top60,h.observed_at
        from public.triovist_21vek_top_snapshots h
        join public.triovist_21vek_top_runs run on run.id=h.run_id
        where lower(h.manager_email)=lower(p_manager) and trim(h.sku)=trim(s.sku)
          and h.error_text is null and h.observed_at between p_created-interval '72 hours' and p_created
          and run.status='complete' and run.finished_at<=p_created
          and nullif(trim(h.keyword),'') is not null
          and (nullif(trim(s.keyword),'') is null
            or replace(lower(trim(h.keyword)),'ё','е')=replace(lower(trim(s.keyword)),'ё','е'))
        order by replace(lower(trim(h.keyword)),'ё','е'),h.observed_at desc,h.id desc
      ) matched
      order by matched.observed_at desc,matched.id desc limit 1
    ) r on r.keyword_count=1
    where (not p_missing_only or s.position is null)
      and (r.position_exact and r.position>0 or r.position_exact=false and r.top60=false)
  )
  select coalesce(jsonb_object_agg(sku,jsonb_build_object('snapshot_id',id,'keyword',keyword,
    'rank',case when position_exact then position end,'outside_top60',not position_exact and not top60,
    'observed_at',observed_at)),'{}'::jsonb) from evidence
$$;
revoke all on function crm_private.triovist_listing_snapshot_evidence_v1(jsonb,text,timestamptz,boolean) from public,anon,authenticated;

create or replace function crm_private.triovist_top30_progress_v1(p_context jsonb,p_manager text,p_created timestamptz)
returns jsonb language sql stable set search_path='' as $$
  with samples as (
    select distinct on (x->>'sku') x->>'sku' sku,coalesce(nullif(x->>'keyword',''),p_context->'listing_baseline_evidence'->(x->>'sku')->>'keyword') keyword,
      coalesce(case when x->>'position' ~ '^[0-9]+([.]0+)?$' then (x->>'position')::numeric::int end,
        (p_context->'listing_baseline_evidence'->(x->>'sku')->>'rank')::int) baseline,
      coalesce((p_context->'listing_baseline_evidence'->(x->>'sku')->>'outside_top60')::boolean,false) baseline_outside_top60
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
    select *, (coalesce(baseline>30,false) or baseline_outside_top60 or coalesce(rank>30,false) or beyond) as target
    from observed
  )
  select jsonb_build_object('target_position',30,'target_count',count(*) filter(where target),
    'completed',count(*) filter(where target and rank between 1 and 30),
    'remaining',count(*) filter(where target and (rank is null or rank>30)),
    'rows',coalesce(jsonb_agg(jsonb_build_object('sku',sku,'rank',rank,'outside_top60',beyond,
      'observed_at',current_observed_at,'target',target,'baseline',baseline,'baseline_outside_top60',baseline_outside_top60) order by sku),'[]'::jsonb))
  from result
$$;
revoke all on function crm_private.triovist_top30_progress_v1(jsonb,text,timestamptz) from public,anon,authenticated;

-- Enrich the approved goal without changing the saved numeric positions or
-- the recorded results of closed tasks.
create or replace function crm_private.triovist_listing_baseline_task_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  c jsonb:=coalesce(new.commercial_context,'{}'::jsonb);
  evidence jsonb;
  goal jsonb;
  finished_at timestamptz;
  month_end_at timestamptz;
begin
  if new.generator_version is distinct from 'uni-brainstorm-subgroup-v2' then return new; end if;
  if not (c ? 'listing_baseline_evidence') then
  evidence:=crm_private.triovist_listing_snapshot_evidence_v1(c,new.manager_email,coalesce(new.created_at,now()),true);
  with samples as (
    select distinct on (x->>'sku') x->>'sku' sku,
      coalesce(nullif(x->>'keyword',''),evidence->(x->>'sku')->>'keyword') keyword,
      coalesce(case when x->>'position' ~ '^[0-9]+([.]0+)?$' then (x->>'position')::numeric::int end,
        (evidence->(x->>'sku')->>'rank')::int) rank,
      coalesce((evidence->(x->>'sku')->>'outside_top60')::boolean,false) beyond
    from jsonb_array_elements(coalesce(c->'listing_samples','[]'::jsonb)||
      coalesce(c->'listing_supplemental_samples','[]'::jsonb)) with ordinality as a(x,n)
    where nullif(x->>'sku','') is not null order by x->>'sku',n
  )
  select jsonb_build_object('target_position',30,'sample_count',count(*),
    'outside_top30',count(*) filter(where rank>30 or beyond),
    'in_top30',count(*) filter(where rank between 1 and 30),
    'unconfirmed',count(*) filter(where rank is null and not beyond),
    'target_skus',coalesce(jsonb_agg(jsonb_build_object('sku',sku,'position',rank,
      'outside_top60',beyond,'keyword',keyword) order by beyond desc,rank desc nulls last,sku)
      filter(where rank>30 or beyond),'[]'::jsonb))
  into goal from samples;
  c:=c||jsonb_build_object('listing_baseline_evidence',evidence,'listing_goal_top30',goal,
    'listing_actions',coalesce((select jsonb_agg(jsonb_build_object('sku',x->>'sku',
      'current_position',x->'position','outside_top60',x->'outside_top60','keyword',x->>'keyword',
      'target_position',30,'action_code','reach_top30','action_label','Вывести в ТОП-30',
      'mandatory_for_subgroup_close',true)) from jsonb_array_elements(goal->'target_skus') x),'[]'::jsonb));
  end if;
  finished_at:=coalesce(new.director_closed_at,new.closed_at,
    case when new.status='verified' then new.verified_at end);
  if finished_at is not null and (c->>'listing_result_at')::timestamptz is distinct from finished_at then
    c:=c||jsonb_build_object('listing_result_at',finished_at,
      'listing_result_evidence',crm_private.triovist_listing_snapshot_evidence_v1(c,new.manager_email,finished_at,false));
    if new.period_month is not null then
      month_end_at:=((new.period_month+interval '1 month')::timestamp at time zone 'Europe/Minsk')-interval '1 microsecond';
      if finished_at>month_end_at then
        c:=c||jsonb_build_object('listing_month_end_at',month_end_at,
          'listing_month_end_evidence',crm_private.triovist_listing_snapshot_evidence_v1(c,new.manager_email,month_end_at,false));
      end if;
    end if;
  end if;
  new.commercial_context:=c;
  return new;
end;
$$;
revoke all on function crm_private.triovist_listing_baseline_task_v1() from public,anon,authenticated;
-- Trigger name sorts after the existing goal trigger.
create trigger triovist_top30_z_baseline_v1
before insert or update of commercial_context,director_closed_at,closed_at,verified_at,status on public.triovist_ai_tasks
for each row execute function crm_private.triovist_listing_baseline_task_v1();

update public.triovist_ai_tasks set commercial_context=commercial_context
where generator_version='uni-brainstorm-subgroup-v2' and period_month in ('2026-11-01','2026-12-01')
and not(commercial_context?'listing_baseline_evidence');

