-- Same observation window, distance and exclusions as crmDayTrace.reviewStops in the day card.
-- Only the yes/no result reaches the director list.
create function crm_private.gps_has_long_review_stop_v1(card jsonb)
returns boolean language plpgsql immutable set search_path='' as $$
declare
  fix record;
  anchor_lat float8; anchor_lng float8;
  since_at timestamptz; previous_at timestamptz;
begin
  for fix in
    with known as materialized (
      select s.start_at,s.end_at,s.lat,s.lng from jsonb_to_recordset(card->'physical_stops')
        s(start_at timestamptz,end_at timestamptz,lat float8,lng float8,classification text)
      where s.classification in ('home','start_zone','planned_tt')
      union all
      select p.stop_start_at,p.stop_end_at,p.lat,p.lng from jsonb_to_recordset(card->'planned_points')
        p(stop_start_at timestamptz,stop_end_at timestamptz,lat float8,lng float8,state text,coordinate_conflict boolean,gps_warning boolean)
      where p.state in ('confirmed','gps_only','gps_and_report') and not coalesce(p.coordinate_conflict,false) and not coalesce(p.gps_warning,false)
    )
    select p.*,p.accuracy between 0 and 50 and p.lat between -90 and 90 and p.lng between -180 and 180
      and p.valid is not false and not coalesce(p.is_mock,false) and not coalesce(p.time_repaired,false)
      and not exists(select from known k where p.t between k.start_at and k.end_at
        and 111195 * (point(p.lat-k.lat,(p.lng-k.lng)*cos(radians((p.lat+k.lat)/2))) <-> point(0,0))<=150) as usable
    from jsonb_array_elements(card->'display_route_points') with ordinality x(item,seq)
    cross join lateral jsonb_to_record(x.item) p(t timestamptz,lat float8,lng float8,accuracy float8,valid boolean,is_mock boolean,time_repaired boolean)
    order by x.seq
  loop
    if fix.usable is not true or fix.t is null then since_at:=null; continue; end if;
    if since_at is null or fix.t<previous_at or fix.t-previous_at>interval '3 minutes'
      or 111195 * (point(fix.lat-anchor_lat,(fix.lng-anchor_lng)*cos(radians((fix.lat+anchor_lat)/2))) <-> point(0,0))>50 then
      since_at:=fix.t; anchor_lat:=fix.lat; anchor_lng:=fix.lng;
    end if;
    if fix.t-since_at>interval '30 minutes' then return true; end if;
    previous_at:=fix.t;
  end loop;
  return false;
end $$;
revoke all on function crm_private.gps_has_long_review_stop_v1(jsonb) from public,anon,authenticated;

create function private.crm_gps_director_day_rows_v1(p_day date)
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
    select user_id,min(started_at) as started,min(arrival) as arrival,
      max(last_point_at) filter(where (last_point_at at time zone 'Europe/Minsk')::date=p_day) as last_fix,
      bool_or(status='active') as active,bool_or(review_stop) as review_stop,
      bool_or(coalesce((card->>'gps_warning_count')::int,0)>0) as check_visits,
      jsonb_agg(jsonb_build_object('id',id,'start',started_at) order by started_at desc nulls last,id) as sessions
    from sessions group by user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'manager',s.name,'started',t.started,'arrival',t.arrival,'last_fix',t.last_fix,
    'active',coalesce(t.active,false),'long_stop',coalesce(t.review_stop,false),'check_visits',coalesce(t.check_visits,false),
    'sessions',coalesce(t.sessions,'[]'::jsonb),'planned',f.planned,'covered',f.covered
  ) order by s.name),'[]'::jsonb) into rows_json
  from staff s left join totals t on t.user_id=s.id left join jsonb_to_recordset(coverage->'manager_rows')
    f(manager text,planned integer,covered integer) on f.manager=s.name;
  return jsonb_build_object('day',p_day,'rows',rows_json,'as_of',now(),'uid',auth.uid());
end $$;
revoke all on function private.crm_gps_director_day_rows_v1(date) from public,anon,authenticated;
grant execute on function private.crm_gps_director_day_rows_v1(date) to authenticated;

create function public.crm_gps_director_day_rows_v1(p_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select private.crm_gps_director_day_rows_v1(p_day);
$$;
revoke all on function public.crm_gps_director_day_rows_v1(date) from public,anon,authenticated;
grant execute on function public.crm_gps_director_day_rows_v1(date) to authenticated;
