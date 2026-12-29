begin;
-- Resolve the day from the signed-in user and the existing territory role checks.
create function private.gps_route_day_v1(p_day date,p_worker text,p_event jsonb)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='6s' as $$
declare
  actor public.users;
  employee public.users;
  scope text;
  requested text;
  result jsonb;
  session_day jsonb;
  visit_times jsonb;
  today date := (now() at time zone 'Europe/Minsk')::date;
  v_ref text := p_event->>'ref';
  title text := btrim(p_event->>'title');
  y float8;
  x float8;
begin
  select * into strict actor from public.users u where u.id=auth.uid() and u.email=public.current_user_email();
  if actor.role='manager' and actor.access_scope='standard' then
    scope:='self';
  elsif actor.role='boss' then
    scope:=private.crm_stands_role_v236346();
  end if;
  requested:=coalesce(p_worker,case when scope='self' then actor.name end);
  if requested is null or scope is null or scope not in ('df','dfs','self') or p_day is null
    or p_day not between today-730 and today+365 then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
  select * into strict employee from public.users u where u.name=requested and u.role='manager' and u.access_scope='standard'
    and (scope='dfs' or scope='df' and u.region=actor.region or scope='self' and u.id=actor.id);
  if (select count(*) from public.users u where u.name=requested)<>1 then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
  if p_event->>'kind'='accept' then
    if scope<>'self' or employee.id<>actor.id or p_day<today or jsonb_typeof(p_event)<>'object'
       or v_ref is null or v_ref !~ '^(n[0-9]{1,14}|w[0-9]{1,14}|[cm][0-9a-f-]{36})$'
       or title is null or length(title) not between 1 and 180 or octet_length(p_event::text)>1500
       then raise exception 'WATCH_INVALID' using errcode='22023';end if;
    if exists(select 1 from public.gps_workdays w where w.user_id=actor.id and w.work_date=p_day)
       and not exists(select 1 from public.gps_workdays w where w.user_id=actor.id and w.work_date=p_day and w.status='active')
       then raise exception 'WATCH_INVALID' using errcode='22023';end if;
    y:=(p_event->>'lat')::float8;x:=(p_event->>'lng')::float8;
    if y is null or x is null or y not between 51 and 57 or x not between 23 and 33 then raise exception 'WATCH_COORD';end if;
    if left(v_ref,1)='c' and not exists(select 1 from public.clients c where c.id=substr(v_ref,2)::uuid and c.manager_name=employee.name)
      or left(v_ref,1)='m' and not exists(select 1 from public.route_physical_points p where p.id=substr(v_ref,2)::uuid and p.manager_name=employee.name and p.active is not false)
      then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
    perform pg_advisory_xact_lock(hashtextextended('watch:'||v_ref||p_day,0));
    if not exists(select 1 from private.route_watch_v1 e where e.worker=employee.id and e.ref=v_ref and e.kind='order' and e.followup=p_day) then
      insert into private.route_watch_v1(actor,worker,day,ref,kind,title,lat,lng,note,followup)
        values(actor.id,employee.id,p_day,v_ref,'order',title,y,x,'Заезд принят менеджером',p_day);
    end if;
    return jsonb_build_object('ok',true);
  end if;
  if p_event is not null and left(v_ref,1)='m' and not exists(
    select 1 from public.route_physical_points p where p.id=substr(v_ref,2)::uuid and p.manager_name=employee.name and p.active is not false)
    then raise exception 'WATCH_SCOPE' using errcode='42501';end if;
  result:=private.route_watch_api_v1(requested,p_day,p_event);
  if p_event is not null then return result;end if;
  if scope='self' then
    -- Personal calendars expose approved or already visited rows, including older visits.
    result:=jsonb_set(result,'{plan}',coalesce((
      select jsonb_agg(item order by seq) from jsonb_array_elements(result->'plan') with ordinality as entries(item,seq)
      join public.route_plans r on r.id=(item->>'id')::uuid and r.manager_name=employee.name and r.visit_date=p_day
      where r.approved is true or lower(r.review_status)='approved' or r.visited is true or r.linked_visit_id is not null
    ),'[]'::jsonb));
  end if;
  select jsonb_build_object('status',w.status,'started_at',w.started_at,'ended_at',w.ended_at,'distance_m',w.total_distance_m,'last_point_at',w.last_point_at,'raw_points',w.raw_points) into session_day
    from public.gps_workdays w where w.user_id=employee.id and w.work_date=p_day
    order by (w.status='active') desc,w.started_at desc nulls last,w.id limit 1;
  select coalesce(jsonb_object_agg(v.id,jsonb_build_object('at',v.created_at,'accuracy',v.gps_accuracy)),'{}') into visit_times
    from public.visits v where v.manager_name=requested and v.date=p_day and not coalesce(v.is_duplicate,false);
  return result||jsonb_build_object('worker',requested,'day',p_day,'role',scope,
    'workday',session_day,'visit_times',visit_times);
end $$;
revoke all on function private.gps_route_day_v1(date,text,jsonb) from public,anon,authenticated;
grant execute on function private.gps_route_day_v1(date,text,jsonb) to authenticated;
create function public.crm_gps_route_day_v1(p_day date,p_worker text default null,p_event jsonb default null)
returns jsonb language sql security invoker set search_path='' as $$
  select private.gps_route_day_v1(p_day,p_worker,p_event)
$$;
revoke all on function public.crm_gps_route_day_v1(date,text,jsonb) from public,anon,authenticated;
grant execute on function public.crm_gps_route_day_v1(date,text,jsonb) to authenticated;
commit;
