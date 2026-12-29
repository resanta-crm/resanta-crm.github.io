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
  planned as materialized (
    select r.* from route_points r
    where r.visit_date between p_from and p_to and not coalesce(r.removed,false)
      and (r.approved is true or r.review_status='approved')
      and (manager_filter='all' or r.manager_name=manager_filter)
  ),
  plan_points as materialized (
    select manager_name,point_key,min(visit_date) first_due,min(client_name) client_name,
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
  daily_plan as (
    select visit_date as day,count(*) planned_count
    from (select distinct visit_date,manager_name,point_key from planned) p group by visit_date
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
       'actual',coalesce(f.actual_count,0),'covered',coalesce(f.covered_count,0)))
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
  ),'[]'::jsonb)) else '{}'::jsonb end into result;
  return result;
end;
$$;
revoke all on function crm_private.route_coverage_core_v1(date,date,text,text[],boolean) from public,anon,authenticated;

-- Preserve the existing period contract and its role check inside the shared calculation.
create or replace function public.crm_route_period_coverage_v1(p_from date,p_to date,p_manager text default 'all')
returns jsonb language sql stable security definer set search_path='' as $$
  select crm_private.route_coverage_core_v1(p_from,p_to,p_manager,null,false);
$$;

create function private.crm_route_month_coverage_v1(p_month date,p_manager text,p_detail boolean)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor_scope text; actor_region text; team text[]; result jsonb;
  selection text:=coalesce(nullif(trim(p_manager),''),'all');
  month_end date:=(p_month+interval '1 month'-interval '1 day')::date;
begin
  if auth.uid() is null or not public.gps_has_control_access() then
    raise exception 'COVERAGE_FORBIDDEN' using errcode='42501';
  end if;
  select region into actor_region from public.users where id=auth.uid() and role='boss';
  actor_scope:=private.crm_stands_role_v236346();
  if actor_scope is null or actor_scope not in ('df','dfs') then raise exception 'COVERAGE_FORBIDDEN' using errcode='42501'; end if;
  if p_month is null or extract(day from p_month)<>1 or p_month<date '2026-08-01'
    or p_month>(now() at time zone 'Europe/Minsk')::date then raise exception 'COVERAGE_MONTH' using errcode='22023'; end if;
  select coalesce(array_agg(name),'{}'::text[]) into team from public.users where role='manager' and access_scope='standard'
    and (actor_scope='dfs' or region=actor_region);
  if selection<>'all' and not selection=any(team) then raise exception 'COVERAGE_SCOPE' using errcode='42501'; end if;
  result:=crm_private.route_coverage_core_v1(p_month,month_end,selection,team,coalesce(p_detail,false));
  return (result-'missing_due'-'days')||jsonb_build_object('uid',auth.uid());
end $$;
revoke all on function private.crm_route_month_coverage_v1(date,text,boolean) from public,anon,authenticated;
grant execute on function private.crm_route_month_coverage_v1(date,text,boolean) to authenticated;

create function public.crm_route_month_coverage_v1(p_month date,p_manager text default 'all',p_detail boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.crm_route_month_coverage_v1(p_month,p_manager,p_detail);
$$;
revoke all on function public.crm_route_month_coverage_v1(date,text,boolean) from public,anon,authenticated;
grant execute on function public.crm_route_month_coverage_v1(date,text,boolean) to authenticated;
