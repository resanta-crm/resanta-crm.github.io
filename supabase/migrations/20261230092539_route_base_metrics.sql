-- Comparable coverage, shared by the route calendar and GPS director overview.
-- A physical point is counted once per manager in the selected period.
create or replace function crm_private.route_coverage_core_v1(p_from date,p_to date,p_manager text,p_team text[],p_detail boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor_role text;
  manager_filter text:=coalesce(nullif(trim(p_manager),''),'all');
  today_minsk date:=(now() at time zone 'Europe/Minsk')::date;
  cutoff date:=least(p_to,today_minsk);
  result jsonb;
begin
  select u.role into actor_role from public.users u where u.id=auth.uid();
  if actor_role is distinct from 'boss' then
    raise exception 'Доступ к покрытию маршрутов только для руководителя' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>41 or p_from<date '2026-08-01' then
    raise exception 'Покрытие доступно с 01.08.2026 за период до 42 дней' using errcode='22023';
  end if;

  with candidate_managers as materialized (
    select u.name from public.users u
    where u.role='manager' and coalesce(u.access_scope,'')<>'triovist' and nullif(u.name,'') is not null
    union
    select distinct r.manager_name from public.route_plans r
    where r.visit_date between p_from and p_to and nullif(r.manager_name,'') is not null
      and not exists(select 1 from public.users u where u.name=r.manager_name and
        (u.role='boss' or u.access_scope='triovist'))
  ),
  managers as materialized (
    select name from candidate_managers where p_team is null or name=any(p_team)
  ),
  reports as materialized (
    select v.*,coalesce(nullif(v.manager_name,''),u.name) performer
    from public.visits v left join public.users u on u.id=v.manager_id
    where v.date between p_from and cutoff
      and not coalesce(v.is_duplicate,false)
      and coalesce(v.result,'') !~* '(^call$|^phone$|звонок|прозвон)'
  ),
  relevant_routes as materialized (
    select r.*
    from public.route_plans r
    where (r.visit_date between p_from and p_to
      or exists(select 1 from reports v where v.route_plan_id=r.id::text or r.linked_visit_id=v.id::text))
      and not coalesce(r.is_office_day,false) and not coalesce(r.is_network_point,false)
      and r.manager_name in(select name from managers)
  ),
  route_points as materialized (
    select r.*,coalesce(
      'p:'||r.physical_point_id::text,'p:'||key_point.id::text,'p:'||member.point_id,
      case when nullif(r.physical_point_key,'') is not null then 'k:'||r.physical_point_key end,
      case when r.client_id is not null then 'c:'||r.client_id::text||':'||
        regexp_replace(lower(coalesce(r.city,'')||coalesce(r.address,'')),'[^[:alnum:]]+','','g') end,
      'r:'||r.id::text
    ) point_key
    from relevant_routes r
    left join public.route_physical_points key_point on key_point.point_key=r.physical_point_key
    left join lateral (
      select case when count(distinct p.id)=1 then min(p.id::text) end point_id
      from public.route_physical_point_clients pc join public.route_physical_points p on p.id=pc.point_id
      where (pc.client_id=r.client_id or pc.client_id=any(r.linked_client_ids))
        and p.manager_name=r.manager_name
        and (nullif(trim(r.address),'') is null or
          regexp_replace(lower(coalesce(r.city,'')||coalesce(r.address,'')),'[^[:alnum:]]+','','g')
          =regexp_replace(lower(coalesce(p.city,'')||coalesce(p.address,'')),'[^[:alnum:]]+','','g'))
    ) member on r.physical_point_id is null and key_point.id is null
  ),
  qualifying_absences as materialized (
    select lower(btrim(manager_name)) manager_key,date_from,date_to from public.manager_absences
    where status='active' and lower(btrim(reason)) in ('отпуск','больничный')
      and date_from<=p_to and date_to>=p_from
  ),
  planned as materialized (
    select r.*,exists(select from qualifying_absences a
      where a.manager_key=lower(btrim(r.manager_name)) and r.visit_date between a.date_from and a.date_to) as absent
    from route_points r
    where r.visit_date between p_from and p_to and not coalesce(r.removed,false)
      and (r.approved is true or r.review_status='approved')
      and (manager_filter='all' or r.manager_name=manager_filter)
  ),
  scheduled_points as materialized (
    select manager_name,point_key,min(visit_date) original_due,min(visit_date) filter(where not absent) working_due,
      min(client_name) client_name,
      min(city) city,min(address) address
    from planned group by manager_name,point_key
  ),
  visit_candidates as materialized (
    select v.*,coalesce(link.manager_name,v.performer) credited_manager,
      coalesce(link.point_key,
        case when same_day.n=1 then same_day.point_key end,
        case when membership.n=1 then 'p:'||membership.point_id end,
        case when membership.n=0 and same_day.n=0 and v.client_id is not null then
          'c:'||v.client_id::text||':'||regexp_replace(lower(coalesce(c.city,'')||coalesce(c.address,'')),'[^[:alnum:]]+','','g') end
      ) point_key,
      link.id linked_route_id,link.link_status,link.linked_visit_id route_visit_id
    from reports v
    left join public.clients c on c.id=v.client_id
    left join lateral (
      select r.* from route_points r
      where r.id::text=v.route_plan_id or r.linked_visit_id=v.id::text
      order by (r.id::text=v.route_plan_id) desc nulls last,r.visit_date desc,r.id limit 1
    ) link on true
    left join lateral (
      select count(distinct r.point_key) n,min(r.point_key) point_key
      from route_points r
      where r.visit_date=v.date and r.manager_name=v.performer
        and not coalesce(r.removed,false) and (r.approved is true or r.review_status='approved')
        and (r.client_id=v.client_id or v.client_id=any(r.linked_client_ids))
    ) same_day on true
    left join lateral (
      select count(distinct p.id) n,min(p.id::text) point_id
      from public.route_physical_point_clients pc join public.route_physical_points p on p.id=pc.point_id
      where pc.client_id=v.client_id and p.manager_name=v.performer
    ) membership on true
    -- A network transfer or office marker is not a customer visit.
    where not exists(select 1 from public.route_plans excluded
      where excluded.id::text=v.route_plan_id and
        (coalesce(excluded.is_network_point,false) or coalesce(excluded.is_office_day,false)))
  ),
  classified as materialized (
    select v.*,
      (point_key is not null and
       not (coalesce(link_status,'')='boss_rejected_gps_review' and
          (route_visit_id is null or route_visit_id=id::text))
       and (gps_status='confirmed' or date<date '2026-08-19'
        or (linked_route_id is not null and (route_visit_id is null or route_visit_id=id::text)
          and link_status in ('verified_visit_gps','verified_visit_evidence','boss_confirmed_gps_review')))) confirmed
    from visit_candidates v
    where credited_manager in(select name from managers)
      and (manager_filter='all' or credited_manager=manager_filter)
  ),
  actual_points as materialized (
    select credited_manager manager_name,point_key,count(*) reports,min(date) first_visit,max(date) last_visit
    from classified where confirmed group by credited_manager,point_key
  ),
  assessed_points as materialized (
    -- A confirmed visit (also by a substitute against the original route) still fulfils the plan.
    select s.*,coalesce(s.working_due,s.original_due) first_due,
      (s.working_due is null and a.point_key is null) as excused
    from scheduled_points s left join actual_points a using(manager_name,point_key)
  ),
  plan_points as materialized (
    select * from assessed_points where not excused
  ),
  client_base as materialized (
    select c.id,c.manager_name,lower(btrim(c.name)) label,
      count(*) over (partition by c.manager_name,lower(btrim(c.name))) matches
    from public.clients c join managers m on m.name=c.manager_name
    where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
      and lower(btrim(c.client_status)) in ('рабочий','потенциальный')
      and (manager_filter='all' or c.manager_name=manager_filter)
  ),
  route_accounts as materialized (
    select distinct manager_name,account from planned p
    cross join lateral unnest(array_append(p.linked_client_ids,p.client_id)) account
    where account is not null
  ),
  coverage_base as (
    select b.id,b.manager_name,exists(select from public.tasks t where t.client_id=b.id and t.manager_name=b.manager_name
      and t.source='route_call_monthly' and t.due_date between p_from and p_to
      and (t.done or t.review_status is distinct from 'stale_review')) call_task,(a.account is not null or (b.matches=1 and exists(
      select from planned p where p.manager_name=b.manager_name and p.client_id is null
      and coalesce(cardinality(p.linked_client_ids),0)=0 and lower(btrim(p.client_name))=b.label))) routed
    from client_base b left join route_accounts a on a.manager_name=b.manager_name and a.account=b.id
  ),
  calendar_conflicts as materialized (
    select performer,date,count(*) reports from reports v where performer in (select name from managers)
      and (manager_filter='all' or performer=manager_filter)
      and exists(select from qualifying_absences a where a.manager_key=lower(btrim(v.performer)) and v.date between a.date_from and a.date_to)
    group by performer,date
  ),
  daily_plan as (
    select p.visit_date as day,count(*) original_count,count(*) filter(where not p.absent or f.point_key is not null) planned_count
    from (select distinct visit_date,manager_name,point_key,absent from planned) p
    left join (select distinct date,credited_manager,point_key from classified where confirmed) f
      on f.date=p.visit_date and f.credited_manager=p.manager_name and f.point_key=p.point_key
    group by p.visit_date
  ),
  daily_fact as (
    select day,count(*) actual_count,count(*) filter(where in_day_plan) covered_count
    from (
      select distinct v.date as day,v.credited_manager,v.point_key,exists(
        select 1 from planned p where p.visit_date=v.date and p.manager_name=v.credited_manager and p.point_key=v.point_key
      ) in_day_plan
      from classified v where v.confirmed
    ) f group by day
  )
  select jsonb_build_object(
    'version','route-period-coverage-v1',
    'period',jsonb_build_object('from',p_from,'to',p_to,'cutoff',cutoff,'manager',manager_filter),
    'base_clients',(select count(*) from coverage_base),
        'routed_clients',(select count(*) from coverage_base where routed),
        'call_only_clients',(select count(*) from coverage_base where call_task and not routed),
        'calendar_checks',(select coalesce(sum(reports),0) from calendar_conflicts),
        'original_planned_points',(select count(*) from assessed_points),
    'excused_points',(select count(*) from assessed_points where excused),
    'planned_points',(select count(*) from plan_points),
    'due_points',(select count(*) from plan_points where first_due<=cutoff),
    'covered_points',(select count(*) from plan_points p join actual_points a using(manager_name,point_key)),
    'due_covered_points',(select count(*) from plan_points p join actual_points a using(manager_name,point_key) where p.first_due<=cutoff),
    'actual_points',(select count(*) from actual_points),
    'offplan_points',(select count(*) from actual_points a where not exists(select 1 from plan_points p where p.manager_name=a.manager_name and p.point_key=a.point_key)),
    'physical_reports',(select count(*) from classified),
    'confirmed_reports',(select count(*) from classified where confirmed),
    'unconfirmed_reports',(select count(*) from classified where not coalesce(confirmed,false)),
    'unresolved_reports',(select count(*) from classified where point_key is null),
    'manager_rows',coalesce((
      select jsonb_agg(jsonb_build_object('manager',m.name,
        'base_clients',(select count(*) from coverage_base where manager_name=m.name),
        'routed_clients',(select count(*) from coverage_base where manager_name=m.name and routed),
        'call_only_clients',(select count(*) from coverage_base where manager_name=m.name and call_task and not routed),
        'calendar_checks',(select coalesce(sum(reports),0) from calendar_conflicts where performer=m.name),
        'excused',(select count(*) from assessed_points p where p.manager_name=m.name and p.excused),
        'planned',(select count(*) from plan_points p where p.manager_name=m.name),
        'covered',(select count(*) from plan_points p join actual_points a using(manager_name,point_key) where p.manager_name=m.name),
        'actual',(select count(*) from actual_points a where a.manager_name=m.name),
        'due',(select count(*) from plan_points p where p.manager_name=m.name and p.first_due<=cutoff),
        'due_covered',(select count(*) from plan_points p join actual_points a using(manager_name,point_key) where p.manager_name=m.name and p.first_due<=cutoff))
        order by m.name)
      from managers m where manager_filter='all' or m.name=manager_filter
    ),'[]'::jsonb),
    'days',coalesce((
      select jsonb_object_agg(coalesce(p.day,f.day)::text,jsonb_build_object('planned',coalesce(p.planned_count,0),
       'excused',coalesce(p.original_count-p.planned_count,0),'actual',coalesce(f.actual_count,0),'covered',coalesce(f.covered_count,0)))
      from daily_plan p full join daily_fact f using(day)
    ),'{}'::jsonb),
    'missing_due',coalesce((
      select jsonb_agg(jsonb_build_object('manager',p.manager_name,'client',p.client_name,'city',p.city,
        'address',p.address,'first_due',p.first_due) order by p.first_due,p.manager_name,p.client_name)
      from plan_points p where p.first_due<=cutoff
      and not exists(select 1 from actual_points a where a.manager_name=p.manager_name and a.point_key=p.point_key)
    ),'[]'::jsonb)
  ) || case when p_detail then jsonb_build_object('outlets',coalesce((
    select jsonb_agg(jsonb_build_object('manager',p.manager_name,'client',p.client_name,'city',p.city,
      'address',p.address,'due',p.first_due,'visited',a.first_visit,'last_visit',a.last_visit)
      order by p.manager_name,p.client_name,p.point_key)
    from plan_points p left join actual_points a using(manager_name,point_key)
  ),'[]'::jsonb), 'excused_outlets',coalesce((
    select jsonb_agg(jsonb_build_object('manager',p.manager_name,'client',p.client_name,'city',p.city,'address',p.address,
      'due',p.original_due) order by p.manager_name,p.client_name,p.point_key)
    from assessed_points p where p.excused
  ),'[]'::jsonb)) else '{}'::jsonb end into result;
  return result;
end;
$$;

create or replace function private.crm_gps_director_day_rows_v1(p_day date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  scope text; region_name text; coverage jsonb; rows_json jsonb;
  today_minsk date:=(now() at time zone 'Europe/Minsk')::date;
begin
  if auth.uid() is null or not public.gps_has_control_access() then
    raise exception 'GPS_DAY_FORBIDDEN' using errcode='42501';
  end if;
  scope:=private.crm_stands_role_v236346();
  select u.region into region_name from public.users u where u.id=auth.uid() and u.role='boss';
  if not found or scope is null or scope not in ('df','dfs') then
    raise exception 'GPS_DAY_FORBIDDEN' using errcode='42501';
  end if;
  if p_day is null or p_day>today_minsk then raise exception 'GPS_DAY_RANGE' using errcode='22023'; end if;
  if p_day>=date '2026-08-01' then coverage:=public.crm_route_period_coverage_v1(p_day,p_day,'all'); end if;

  with staff as materialized (
    select id,name from public.users where role='manager' and access_scope='standard'
      and (scope='dfs' or region=region_name)
  ), cards as materialized (
    select w.id,w.user_id,w.started_at,w.ended_at,w.status,w.last_point_at,
      public.gps_get_workday_aggregate_director_v236421(w.id) as card
    from staff s join public.gps_workdays w on w.user_id=s.id and w.work_date=p_day
  ), sessions as (
    select c.*,f.arrival,crm_private.gps_has_long_review_stop_v1(c.card) as review_stop
    from cards c left join lateral (
      select min(p.stop_start_at) as arrival from jsonb_to_recordset(c.card->'planned_points')
        p(state text,stop_start_at timestamptz,coordinate_conflict boolean,gps_warning boolean)
      where p.state in ('gps_only','gps_and_report','confirmed')
        and not coalesce(p.coordinate_conflict,false) and not coalesce(p.gps_warning,false)
        and p.stop_start_at>=c.started_at and p.stop_start_at<=coalesce(c.ended_at,now())
        and (p.stop_start_at at time zone 'Europe/Minsk')::date=p_day
    ) f on true
  ), totals as (
    select user_id,
      bool_or((card->>'aggregation_status') is distinct from 'ready' or last_point_at>coalesce((card->>'generated_at')::timestamptz,'-infinity')) refreshing,
      min(started_at) as started,min(arrival) as arrival,
      max(last_point_at) filter(where (last_point_at at time zone 'Europe/Minsk')::date=p_day) as last_fix,
      bool_or(status='active') as active,bool_or(review_stop) as review_stop,
      bool_or(coalesce((card->>'gps_warning_count')::int,0)>0) as check_visits,
      jsonb_agg(jsonb_build_object('id',id,'start',started_at) order by started_at desc nulls last,id) as sessions
    from sessions group by user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'manager',s.name,'started',t.started,'arrival',t.arrival,'last_fix',t.last_fix,
    'refreshing',coalesce(t.refreshing,false),'calendar_checks',coalesce(f.calendar_checks,0),'active',coalesce(t.active,false),'long_stop',coalesce(t.review_stop,false),'check_visits',coalesce(t.check_visits,false),
    'sessions',coalesce(t.sessions,'[]'::jsonb),'planned',f.planned,'covered',f.covered,'excused',coalesce(f.excused,0)
  ) order by s.name),'[]'::jsonb) into rows_json
  from staff s left join totals t on t.user_id=s.id left join jsonb_to_recordset(coverage->'manager_rows')
    f(manager text,planned integer,covered integer,excused integer,calendar_checks integer) on f.manager=s.name;
  return jsonb_build_object('day',p_day,'rows',rows_json,'as_of',now(),'uid',auth.uid());
end $$;
