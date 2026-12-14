create or replace function public.crm_negotiation_visit_effectiveness_v2(
  p_actor uuid,p_manager uuid,p_from date,p_to date,p_offset integer default 0,p_recorded_only boolean default false
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.users;
  today date := timezone('Europe/Minsk',now())::date;
  result jsonb;
begin
  select * into actor from public.users u where u.id=p_actor;
  if actor.id is null or actor.access_scope is distinct from 'standard'
      or actor.region is distinct from 'Витебск' or actor.role not in ('manager','boss')
      or (actor.role='manager' and coalesce(p_manager,p_actor)<>p_actor) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_manager is not null and not exists(select 1 from public.users u
    where u.id=p_manager and u.region=actor.region and u.access_scope='standard'
      and u.role='manager') then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'invalid_period' using errcode='22023';
  end if;

  with field_team as materialized (
    select u.id,u.name from public.users u
    where u.region=actor.region and u.access_scope='standard' and u.role='manager'
  ), staff as materialized (
    select * from field_team where actor.role='boss' or id=actor.id
  ), chosen as (
    select * from staff where p_manager is null or id=p_manager
  ), branch_visits as materialized (
    select v.*,c.name as client_name,c.manager_name as client_manager,
      public.crm_tasks_legal_key_v4(v.client_id) as legal_key
    from crm_private.negotiation_client_visits_v1 v
    join field_team s on s.id=v.manager_id
    join public.clients c on c.id=v.client_id
    where v.date between p_from and least(p_to+7,today)
  ), days as (
    select legal_key,date,count(*) as same_day,lead(date) over(partition by legal_key order by date) as next_visit
    from branch_visits group by legal_key,date
  ), windows as materialized (
    select v.*,s.name as manager_name,v.date+1 as window_from,
      least(v.date+7,d.next_visit-1) as window_to,
      d.same_day=1 and (actor.role='boss' or v.client_manager is not distinct from actor.name) as can_check
    from branch_visits v join chosen s on s.id=v.manager_id
    join days d on d.legal_key=v.legal_key and d.date=v.date
    where v.date<=p_to
  ), daily_cuts as materialized (
    select distinct on (r.report_day) r.id,r.report_day,r.source_message_at
    from public.crm_daily_sales_runs_v4 r
    where r.branch='Витебск' and r.report_day between p_from+1 and least(p_to+7,today-1)
      and r.source_message_at<=now()
    order by r.report_day,r.source_message_at desc,r.received_at desc,r.id desc
  ), roster_names as materialized (
    select c.name as title,public.crm_tasks_legal_key_v4(c.id) as legal_key from public.clients c
    union all
    select a.alias_name,public.crm_tasks_legal_key_v4(a.client_id) from public.client_aliases a
    union all
    select e.name,'entity:'||e.id from public.client360_entities_v1 e
  ), roster_keys as materialized (
    select public.crm_client_exact_key_v236204(title) as exact_name,
      public.crm_client_legal_key_v236374(title) as legal_name,legal_key
    from roster_names
  ), unresolved_names as materialized (
    select distinct r.client_name as title,public.crm_client_exact_key_v236204(r.client_name) as exact_name,
      public.crm_client_legal_key_v236374(r.client_name) as legal_name
    from daily_cuts c join public.crm_daily_sales_rows_v4 r on r.run_id=c.id where r.legal_key is null
  ), exact_matches as (
    select u.title,min(k.legal_key) as legal_key
    from unresolved_names u join roster_keys k on k.exact_name=u.exact_name and u.exact_name<>''
    group by u.title having count(distinct k.legal_key)=1
  ), matching_rows as materialized (
    select c.report_day,r.client_name,coalesce(r.legal_key,m.legal_key) as legal_key,r.qty,r.revenue
    from daily_cuts c join public.crm_daily_sales_rows_v4 r on r.run_id=c.id
    left join exact_matches m on r.legal_key is null and m.title=r.client_name
  ), ambiguous_days as materialized (
    select distinct r.report_day,k.legal_key
    from matching_rows r join unresolved_names u on u.title=r.client_name
    join roster_keys k on u.legal_name<>'' and k.legal_name=u.legal_name
    where r.legal_key is null
  ), daily_sales as materialized (
    select r.report_day,r.legal_key,sum(r.revenue) as turnover,bool_or(r.qty>0 and r.revenue>0) as shipped
    from matching_rows r
    join (select distinct w.legal_key from windows w where w.can_check) k on k.legal_key=r.legal_key
    group by r.report_day,r.legal_key
  ), visit_facts as (
    select w.*,facts.shipped,facts.turnover,
      case
        when not w.can_check or w.window_from>w.window_to then 'unattributed'
        when w.window_to>=today then 'observing'
        when facts.closed_days=w.window_to-w.window_from+1 then 'checked'
        else 'incomplete'
      end as outcome_state
    from windows w
    left join lateral (
      select coalesce(bool_or(s.shipped),false) as shipped,round(sum(s.turnover),2) as turnover,
        count(*) filter(where a.legal_key is null and c.source_message_at >=
          ((c.report_day+time '19:00') at time zone 'Europe/Minsk')) as closed_days
      from daily_cuts c left join daily_sales s on s.report_day=c.report_day and s.legal_key=w.legal_key
      left join ambiguous_days a on a.report_day=c.report_day and a.legal_key=w.legal_key
      where w.can_check and c.report_day between w.window_from and w.window_to
    ) facts on true
  ), records as materialized (
    select n.* from public.crm_negotiation_training_v1 n join chosen s on s.id=n.owner_id
    where n.workspace='production' and (n.audio_parts is not null or n.audio_state='ready')
      and n.created_at >= (p_from::timestamp at time zone 'Europe/Minsk')
      and n.created_at < ((p_to+1)::timestamp at time zone 'Europe/Minsk')
  ), combined as materialized (
    select v.id as visit_id,v.date as day,v.manager_name,v.client_name,v.result,v.has_order,
      n.id as recording_id,n.audio_state,n.visit_followup as forecast,
      n.review->'visit_brief'->>'action' as coaching_action,
      jsonb_build_object('state',v.outcome_state,'from',v.window_from,'to',v.window_to,
        'shipped',v.shipped,'turnover',v.turnover) as outcome,v.created_at as sort_at
    from visit_facts v
    left join lateral (
      select n.id,n.audio_state,n.visit_followup,n.review from public.crm_negotiation_training_v1 n
      where n.workspace='production' and n.owner_id=v.manager_id and n.visit_id=v.id
        and (n.audio_parts is not null or n.audio_state='ready')
      order by (n.visit_followup is not null) desc,n.created_at desc,n.id desc limit 1
    ) n on true
    union all
    select null,(n.created_at at time zone 'Europe/Minsk')::date,n.manager_name,n.prospect_name,
      null,null,n.id,n.audio_state,n.visit_followup,n.review->'visit_brief'->>'action',null,n.created_at
    from records n
    where not exists(select 1 from windows v where v.id=n.visit_id and v.manager_id=n.owner_id)
  ), paged as (
    select * from combined
    where not coalesce(p_recorded_only,false) or recording_id is not null
    order by day desc,sort_at desc,visit_id,recording_id
    limit 31 offset greatest(0,coalesce(p_offset,0))
  )
  select jsonb_build_object(
    'managers',coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from staff s),'[]'::jsonb),
    'metrics',(select jsonb_build_object(
      'visits',count(*) filter(where visit_id is not null),
      'covered',count(*) filter(where visit_id is not null and recording_id is not null),
      'forecasts',count(*) filter(where visit_id is not null and forecast->>'outlook' in ('possible','agreed_next_step')),
      'with_forecast',count(*) filter(where visit_id is not null and forecast is not null),
      'interest',count(*) filter(where visit_id is not null and forecast->>'outlook'='possible'),
      'agreed',count(*) filter(where visit_id is not null and forecast->>'outlook'='agreed_next_step'),
      'positive_checked',count(*) filter(where outcome->>'state'='checked' and forecast->>'outlook' in ('possible','agreed_next_step')),
      'positive_shipped',count(*) filter(where outcome->>'state'='checked' and outcome->>'shipped'='true'
        and forecast->>'outlook' in ('possible','agreed_next_step')),
      'orders',count(*) filter(where has_order),
      'checked',count(*) filter(where outcome->>'state'='checked'),
      'shipped',count(*) filter(where outcome->>'state'='checked' and outcome->>'shipped'='true')
    ) from combined),
    'rows',coalesce((select jsonb_agg(to_jsonb(p)-'sort_at' order by day desc,sort_at desc,visit_id,recording_id) from paged p),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.crm_negotiation_visit_effectiveness_v2(uuid,uuid,date,date,integer,boolean) from public,anon,authenticated;
grant execute on function public.crm_negotiation_visit_effectiveness_v2(uuid,uuid,date,date,integer,boolean) to service_role;
