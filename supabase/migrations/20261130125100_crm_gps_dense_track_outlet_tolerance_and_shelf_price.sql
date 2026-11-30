
-- Match the saved report to a specific approved outlet. Legacy reports can fall back to an unambiguous route row.
create function crm_private.gps_report_route_v1(v public.visits)
returns uuid language sql stable set search_path='' as $$
 with choices as (
  select r.id, case when r.id::text=nullif(v.route_plan_id,'') then 0 when r.linked_visit_id::text=v.id::text then 1 else 2 end priority
  from public.route_plans r
  where r.visit_date=v.date
   and r.manager_name=coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))
   and (r.approved or r.review_status='approved') and not coalesce(r.removed,false) and not coalesce(r.is_office_day,false)
   and (r.id::text=nullif(v.route_plan_id,'') or
     (nullif(v.route_plan_id,'') is null and (r.linked_visit_id::text=v.id::text or r.client_id=v.client_id
       or v.client_id=any(coalesce(r.linked_client_ids,'{}'::uuid[])))))
 )
 select case when count(*)=1 then min(id::text)::uuid end
 from choices where priority=(select min(priority) from choices)
$$;
revoke all on function crm_private.gps_report_route_v1(public.visits) from public,anon,authenticated;

-- The 500-metre reporting tolerance only applies to a saved report at a known outlet and never proves a track session.
create function crm_private.gps_report_distance_v1(p_visit uuid,p_lat double precision,p_lng double precision,p_source text,p_conflict boolean)
returns double precision language sql stable set search_path='' as $$
 select public.gps_haversine_m(v.gps_lat,v.gps_lng,p_lat,p_lng)
 from public.visits v
 where v.id=p_visit and not coalesce(v.is_duplicate,false)
  and not coalesce(p_conflict,false)
  and p_source is not null and p_source not in ('confirmed_visit','missing','none','visit_gps')
  and p_lat between -90 and 90 and p_lng between -180 and 180
  and v.gps_lat between -90 and 90 and v.gps_lng between -180 and 180
  and v.gps_accuracy between 0 and 100
  and coalesce(v.gps_status,'') not in ('no_gps','mock','missing')
$$;
revoke all on function crm_private.gps_report_distance_v1(uuid,double precision,double precision,text,boolean) from public,anon,authenticated;

create function crm_private.gps_display_points_v1(p_workday uuid)
returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   't',p.recorded_at,'lat',p.lat,'lng',p.lng,'accuracy',p.accuracy,'valid',true
 ) order by p.recorded_at,p.id),'[]'::jsonb)
 from public.gps_track_points p join public.gps_workdays w on p.workday_id=w.id and p.user_id=w.user_id
 where w.id=p_workday and (p.is_valid or p.validation_reason='stationary') and not coalesce(p.is_mock,false)
  and p.accuracy between 0 and 60 and p.recorded_at between w.started_at and coalesce(w.ended_at,now())
$$;
revoke all on function crm_private.gps_display_points_v1(uuid) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION public.gps_get_workday_aggregate_director_v2362(p_workday_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  a jsonb;
  w public.gps_workdays%rowtype;
  v_plans jsonb := '[]'::jsonb;
  v_offplan jsonb := '[]'::jsonb;
  v_planned int := 0;
  v_visited int := 0;
  v_review int := 0;
  v_missed int := 0;
  v_offplan_count int := 0;
  v_warning int := 0;
begin
  if not public.gps_has_control_access() then
    raise exception 'Нет доступа к GPS-контролю' using errcode='42501';
  end if;

  select * into w from public.gps_workdays where id=p_workday_id;
  if not found then
    raise exception 'Рабочий день не найден';
  end if;

  select to_jsonb(g) into a
  from public.gps_workday_aggregates g
  where g.workday_id=p_workday_id;

  if a is null then
    return '{}'::jsonb;
  end if;

  with live as (
    select
      e,
      r.visited as route_visited,
      r.link_status,
      v.id as visit_id,
      v.created_at as visit_created_at,
      v.gps_status,
      v.gps_distance,
      v.gps_lat,
      v.gps_lng,
      case
        when lower(coalesce(v.gps_status,''))='confirmed'
          or coalesce(r.visited,false)
          or coalesce(r.link_status,'') in ('verified_visit','verified_visit_gps','boss_confirmed_gps_review')
          then 'confirmed'
        when (e->>'stop_seq') is not null and v.id is not null then 'gps_and_report'
        when (e->>'stop_seq') is not null then 'gps_only'
        when v.id is not null then 'report_no_gps'
        when coalesce(e->>'coord_source','missing')='missing' then 'no_coordinates'
        else 'not_seen'
      end as live_state
    from jsonb_array_elements(coalesce(a->'planned_points','[]'::jsonb)) e
    left join public.route_plans r on r.id::text=e->>'route_plan_id'
    left join lateral (
      select vv.id,vv.created_at,vv.gps_status,vv.gps_distance,vv.gps_lat,vv.gps_lng
      from public.visits vv
      where coalesce(vv.is_duplicate,false)=false
        and vv.date=w.work_date
        and crm_private.gps_report_route_v1(vv)=r.id
      order by (vv.route_plan_id=e->>'route_plan_id') desc,vv.created_at desc
      limit 1
    ) v on true
  ),
  enriched as (
    select
      e || jsonb_build_object(
        'state',live_state,
        'visit_id',visit_id,
        'director_status',
          case
            when live_state in ('confirmed','gps_and_report','gps_only') then 'visited'
            when live_state='report_no_gps' then 'review'
            else 'pending'
          end,
        'visit_recorded',
          (
            visit_id is not null
            or coalesce(route_visited,false)
            or coalesce(link_status,'') in ('verified_visit','verified_visit_gps','boss_confirmed_gps_review')
          ),
        'visit_created_at',visit_created_at,
        'report_gps_status',gps_status,
        'report_gps_distance',gps_distance,
        'report_gps_lat',gps_lat,
        'report_gps_lng',gps_lng,
        'gps_warning',
          (
            visit_id is not null
            and (
              lower(coalesce(gps_status,''))<>'confirmed'
              or coalesce(gps_distance,0)>350
            )
          ),
        'gps_quality',
          case
            when visit_id is not null and lower(coalesce(gps_status,''))='confirmed' then 'confirmed'
            when visit_id is not null then 'warning'
            when (e->>'stop_seq') is not null then 'track'
            when coalesce(route_visited,false) or coalesce(link_status,'') in ('verified_visit','verified_visit_gps','boss_confirmed_gps_review') then 'recorded'
            else 'none'
          end
      ) as row_json,
      live_state
    from live
  )
  select
    coalesce(jsonb_agg(row_json order by coalesce((row_json->>'sort_order')::int,9999),row_json->>'client_name'),'[]'::jsonb),
    count(*)::int,
    count(*) filter(where live_state in ('confirmed','gps_and_report','gps_only'))::int,
    count(*) filter(where live_state='report_no_gps')::int,
    count(*) filter(where live_state in ('not_seen','no_coordinates'))::int
  into v_plans,v_planned,v_visited,v_review,v_missed
  from enriched;

  with visit_rows as (
    select
      v.id,
      v.client_id,
      v.route_plan_id,
      coalesce(c.name,'Внеплановый визит') as client_name,
      c.city,
      c.address,
      v.created_at,
      v.gps_status,
      v.gps_distance,
      v.gps_lat,
      v.gps_lng,
      v.result,crm_private.gps_report_route_v1(v) as approved_plan
    from public.visits v
    left join public.clients c on c.id=v.client_id
    where coalesce(v.is_duplicate,false)=false
      and v.date=w.work_date
      and coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))=w.manager_name
  ),
  offplan as (
    select v.*
    from visit_rows v
    where v.approved_plan is null
  )
  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'visit_id',id,
          'client_id',client_id,
          'client_name',client_name,
          'city',city,
          'address',address,
          'created_at',created_at,
          'gps_status',gps_status,
          'gps_distance',gps_distance,
          'lat',gps_lat,
          'lng',gps_lng,
          'result',result,
          'gps_warning',
            (
              lower(coalesce(gps_status,''))<>'confirmed'
              or coalesce(gps_distance,0)>350
            )
        )
        order by created_at
      ),
      '[]'::jsonb
    ),
    count(*)::int
  into v_offplan,v_offplan_count
  from offplan;

  select
    coalesce((
      select count(*)
      from jsonb_array_elements(v_plans) e
      where coalesce((e->>'gps_warning')::boolean,false)
    ),0)
    +
    coalesce((
      select count(*)
      from jsonb_array_elements(v_offplan) e
      where coalesce((e->>'gps_warning')::boolean,false)
    ),0)
  into v_warning;

  return a || jsonb_build_object(
    'planned_points',v_plans,
    'planned_count',v_planned,
    'visited_count',v_visited,
    'review_count',v_review,
    'missed_count',v_missed,
    'offplan_visits',v_offplan,
    'offplan_count',v_offplan_count,
    'visit_total',v_visited+v_offplan_count,
    'gps_warning_count',v_warning,
    'director_version','v23.6.2'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.gps_get_workday_aggregate_director_v236421(p_workday_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  a jsonb;
  p jsonb;
  f record;
  newplans jsonb:='[]'::jsonb;
  stops jsonb;
  stop_match jsonb;
  w public.gps_workdays%rowtype;
  z public.gps_home_zones_v236417%rowtype;
  depart timestamptz;
  basis text:='gps_started';
  visited_n integer:=0;
  report_n integer:=0;
  warning_n integer:=0;
  near_m double precision;
  report_id uuid;
begin
  if not public.gps_has_control_access() then
    raise exception 'Нет доступа к GPS-контролю' using errcode='42501';
  end if;

  a:=public.gps_get_workday_aggregate_director_v2365(p_workday_id);
  select * into w from public.gps_workdays where id=p_workday_id;
  select * into z from public.gps_home_zones_v236417 where user_id=w.user_id limit 1;
  stops:=public.gps_classify_workday_stops_v236421(p_workday_id);

  for p in select value from jsonb_array_elements(coalesce(a->'planned_points','[]'::jsonb))
  loop
    f:=null;stop_match:=null;near_m:=null;
    if nullif(p->>'route_plan_id','') is not null then
      select x.* into f
      from public.gps_workday_visit_facts_v236421(p_workday_id) x
      where x.route_plan_id=(p->>'route_plan_id')::uuid
      limit 1;
    end if;

    if f.route_plan_id is not null then
      report_id:=coalesce(f.visit_id,nullif(p->>'visit_id','')::uuid);
      near_m:=crm_private.gps_report_distance_v1(report_id,f.trusted_lat,f.trusted_lng,f.coordinate_source,f.coordinate_conflict);
      if f.actual_arrival_at is not null then
        select e into stop_match
        from jsonb_array_elements(coalesce(stops,'[]'::jsonb)) e
        where e->>'classification'='planned_tt'
          and e->>'matched_client_name'=f.client_name
          and nullif(e->>'start_at','')::timestamptz<=f.actual_departure_at+interval '2 minutes'
          and nullif(e->>'end_at','')::timestamptz>=f.actual_arrival_at-interval '2 minutes'
        order by greatest(0,extract(epoch from(
          least(nullif(e->>'end_at','')::timestamptz,f.actual_departure_at)
          - greatest(nullif(e->>'start_at','')::timestamptz,f.actual_arrival_at)
        ))) desc
        limit 1;
      end if;

      p:=p||jsonb_build_object(
        'lat',f.trusted_lat,'lng',f.trusted_lng,
        'coordinate_source',f.coordinate_source,
        'coordinate_conflict',f.coordinate_conflict,
        'actual_arrival_at',f.actual_arrival_at,
        'actual_departure_at',f.actual_departure_at,
        'actual_minutes',f.actual_minutes,
        'arrival_delta_minutes',f.arrival_delta_minutes,
        'visit_gps_status',f.visit_gps_status,
        'report_exists',report_id is not null,
        'report_distance_to_tt',round(near_m::numeric,0),
        'report_within_tolerance',coalesce(near_m<=500,false),
        'gps_warning',report_id is not null and (
         f.trusted_lat is null or coalesce(f.coordinate_conflict,false)
         or (f.actual_arrival_at is null and (near_m is null or near_m>500))
         or near_m>500),
        'stop_seq',case when stop_match is null then null else nullif(stop_match->>'seq','')::integer end,
        'stop_start_at',case when stop_match is null then null else stop_match->>'start_at' end,
        'stop_end_at',case when stop_match is null then null else stop_match->>'end_at' end,
        'stop_minutes',case when stop_match is null then null else nullif(stop_match->>'minutes','')::numeric end,
        'distance_m',case when f.actual_arrival_at is null then null else p->'distance_m' end,
        'state',case
          when f.actual_arrival_at is not null and report_id is not null then 'gps_and_report'
          when f.actual_arrival_at is not null then 'gps_only'
          when f.trusted_lat is null or coalesce(f.coordinate_conflict,false) then 'no_coordinates'
          when report_id is not null and near_m<=500 then 'report_nearby'
          when report_id is not null then 'report_no_gps'
          else 'pending'
        end
      );
      if f.actual_arrival_at is not null then visited_n:=visited_n+1; end if;
      if report_id is not null then report_n:=report_n+1;end if;
      if coalesce((p->>'gps_warning')::boolean,false) then warning_n:=warning_n+1;end if;
    end if;
    newplans:=newplans||jsonb_build_array(p);
  end loop;

  select nullif(e->>'end_at','')::timestamptz into depart
  from jsonb_array_elements(coalesce(stops,'[]'::jsonb)) e
  where nullif(e->>'seq','')::integer=1
    and e->>'classification' in ('home','start_zone')
    and coalesce(nullif(e->>'minutes','')::numeric,0)>=10
  limit 1;

  if depart is not null then
    basis:=case when z.status='confirmed' then 'confirmed_home_zone' else 'suggested_start_zone' end;
  else
    depart:=w.started_at;
  end if;

  return a||jsonb_build_object(
    'planned_points',newplans,'physical_stops',coalesce(stops,'[]'::jsonb),
    'visited_count',visited_n,'planned_report_count',report_n,
    'visit_total',report_n+coalesce((a->>'offplan_count')::integer,0),
    'gps_warning_count',warning_n+(
      select count(*) from jsonb_array_elements(coalesce(a->'offplan_visits','[]'::jsonb)) e
      where coalesce((e->>'gps_warning')::boolean,false)),
    'display_route_points',crm_private.gps_display_points_v1(p_workday_id),
    'gps_enabled_at',w.started_at,'actual_departure_at',depart,
    'departure_basis',basis,'home_zone_status',coalesce(z.status,'none'),
    'home_zone_evidence_workdays',coalesce(z.evidence_workdays,0),
    'home_zone_starts_within_150m',coalesce(z.starts_within_150m,0),
    'director_version','v23.6.425'
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.gps_get_offplan_gps_stops_v2365(p_workday_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  w public.gps_workdays%rowtype;
  a jsonb;
  v_result jsonb := '[]'::jsonb;
begin
  if not public.gps_has_control_access() then
    raise exception 'Нет доступа к GPS-контролю' using errcode='42501';
  end if;

  select * into w from public.gps_workdays where id=p_workday_id;
  if not found then return '[]'::jsonb; end if;

  select to_jsonb(g) into a
  from public.gps_workday_aggregates g
  where g.workday_id=p_workday_id;
  if a is null then return '[]'::jsonb; end if;

  with stops as (
    select
      (e->>'seq')::int as seq,
      (e->>'start_at')::timestamptz as start_at,
      (e->>'end_at')::timestamptz as end_at,
      round(coalesce((e->>'minutes')::numeric,0),1) as minutes,
      (e->>'lat')::double precision as lat,
      (e->>'lng')::double precision as lng
    from jsonb_array_elements(coalesce(a->'physical_stops','[]'::jsonb)) e
    where nullif(e->>'lat','') is not null
      and nullif(e->>'lng','') is not null
      and coalesce((e->>'minutes')::numeric,0) >= 5
  ),
  eligible as (
    select s.*
    from stops s
    where not exists (
      select 1
      from public.gps_workday_visit_facts_v236421(p_workday_id) f
      where f.trusted_lat is not null and f.trusted_lng is not null and not coalesce(f.coordinate_conflict,false)
        and public.gps_haversine_m(s.lat,s.lng,f.trusted_lat,f.trusted_lng)<=250
    )
    and not exists (
      select 1
      from public.visits v
      where coalesce(v.is_duplicate,false)=false
        and v.date=w.work_date
        and lower(coalesce(v.manager_name,''))=lower(w.manager_name)
        and v.gps_lat is not null and v.gps_lng is not null
        and v.created_at between s.start_at - interval '20 minutes' and s.end_at + interval '20 minutes'
        and public.gps_haversine_m(s.lat,s.lng,v.gps_lat,v.gps_lng) <= 250
    )
  ),
  cand as (
    select
      s.seq,
      cl.id as client_id,
      cl.name as client_name,
      cl.city,
      cl.address,
      public.gps_haversine_m(s.lat,s.lng,coalesce(cl.gps_lat,cl.lat),coalesce(cl.gps_lng,cl.lng)) as distance_m,
      exists (
        select 1 from public.route_plans rp
        where rp.manager_name=w.manager_name
          and rp.visit_date=w.work_date
          and rp.client_id=cl.id
          and (coalesce(rp.removed,false)=true or coalesce(rp.review_status,'')<>'approved')
      ) as route_not_approved
    from eligible s
    join public.clients cl
      on coalesce(cl.gps_lat,cl.lat) is not null
     and coalesce(cl.gps_lng,cl.lng) is not null
     and public.gps_haversine_m(s.lat,s.lng,coalesce(cl.gps_lat,cl.lat),coalesce(cl.gps_lng,cl.lng)) <= 250
    where not exists (
      select 1 from public.route_plans ar
      where ar.manager_name=w.manager_name
        and ar.visit_date=w.work_date
        and ar.client_id=cl.id
        and coalesce(ar.removed,false)=false
        and coalesce(ar.review_status,'')='approved'
    )
    and not exists (
      select 1 from public.visits vv
      where coalesce(vv.is_duplicate,false)=false
        and vv.date=w.work_date
        and lower(coalesce(vv.manager_name,''))=lower(w.manager_name)
        and vv.client_id=cl.id
    )
  ),
  cand_agg as (
    select seq,
      count(*)::int as candidate_count,
      jsonb_agg(jsonb_build_object(
        'client_id',client_id,
        'client_name',client_name,
        'city',city,
        'address',address,
        'distance_m',round(distance_m::numeric,0),
        'route_not_approved',route_not_approved
      ) order by distance_m,client_name) as candidates
    from cand
    group by seq
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'cluster_id',s.seq,
      'first_seq',s.seq,
      'last_seq',s.seq,
      'start_at',s.start_at,
      'end_at',s.end_at,
      'minutes',s.minutes,
      'lat',s.lat,
      'lng',s.lng,
      'candidate_count',ca.candidate_count,
      'ambiguous',ca.candidate_count>1,
      'client_id',case when ca.candidate_count=1 then ca.candidates->0->>'client_id' else null end,
      'client_name',case when ca.candidate_count=1 then ca.candidates->0->>'client_name' else 'Несколько клиентов рядом' end,
      'city',case when ca.candidate_count=1 then ca.candidates->0->>'city' else null end,
      'address',case when ca.candidate_count=1 then ca.candidates->0->>'address' else null end,
      'distance_m',case when ca.candidate_count=1 then (ca.candidates->0->>'distance_m')::numeric else null end,
      'route_not_approved',case when ca.candidate_count=1 then coalesce((ca.candidates->0->>'route_not_approved')::boolean,false) else false end,
      'candidates',ca.candidates,
      'gps_only',true
    ) order by s.start_at
  ),'[]'::jsonb)
  into v_result
  from eligible s
  join cand_agg ca on ca.seq=s.seq;

  return v_result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.gps_director360_evidence_v20261106(p_from date, p_to date, p_manager text DEFAULT 'all'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
DECLARE
 v_result jsonb;
 v_manager text:=coalesce(nullif(trim(p_manager),''),'all');
BEGIN
 IF auth.uid() IS NULL OR NOT public.gps_has_control_access() THEN
  RAISE EXCEPTION 'Нет доступа к директорскому GPS-обзору' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR p_to>current_date
   OR p_to-p_from>41 OR p_from<date '2024-01-01' THEN
  RAISE EXCEPTION 'Период GPS: максимум 42 дня, не позднее сегодняшней даты'
   USING ERRCODE='22007';
 END IF;
 IF v_manager<>'all' AND lower(v_manager) NOT IN
   ('ачинович','руднев','шкуран') THEN
  RAISE EXCEPTION 'Недопустимый менеджер GPS' USING ERRCODE='22023';
 END IF;
 WITH
 days AS MATERIALIZED (
  SELECT DISTINCT ON (w.work_date,lower(trim(w.manager_name)))
   w.id,w.work_date,w.manager_name,w.status workday_status,
   w.last_point_at,w.last_sync_at,a.aggregation_status,a.generated_at,
   a.source_updated_at,a.stop_count,a.planned_count,a.visited_count,a.valid_points
  FROM public.gps_workdays w
  LEFT JOIN public.gps_workday_aggregates a ON a.workday_id=w.id
  WHERE w.work_date BETWEEN (p_to-41) AND p_to
   AND (v_manager='all' OR lower(trim(w.manager_name))=lower(v_manager))
   AND lower(trim(w.manager_name)) IN ('ачинович','руднев','шкуран')
  ORDER BY w.work_date,lower(trim(w.manager_name)),
   w.started_at DESC NULLS LAST,w.id
 ),
 facts AS MATERIALIZED (
  SELECT d.id workday_id,d.work_date,d.manager_name,d.workday_status,
    d.aggregation_status,d.generated_at,d.source_updated_at,
    f.route_plan_id,f.client_name,f.city,f.address,
    (f.visit_id IS NOT NULL) report_exists,
    (f.actual_arrival_at IS NOT NULL AND f.actual_departure_at IS NOT NULL
      AND coalesce(f.actual_minutes,0)>=2) gps_session,
    (f.trusted_lat IS NULL OR f.trusted_lng IS NULL) coordinates_missing,
    coalesce(f.coordinate_conflict,false) coordinate_conflict,
    f.coordinate_source,f.actual_minutes,
    coalesce(crm_private.gps_report_distance_v1(f.visit_id,f.trusted_lat,f.trusted_lng,f.coordinate_source,f.coordinate_conflict)<=500,false) report_within_tolerance,
    f.actual_arrival_at,f.actual_departure_at
  FROM days d
  CROSS JOIN LATERAL public.gps_workday_visit_facts_v236421(d.id) f
 ),
 selected AS MATERIALIZED (
  SELECT f.*,
   (f.coordinates_missing OR f.coordinate_conflict) coordinates_issue,
   (f.report_exists AND NOT f.gps_session AND NOT f.report_within_tolerance) report_without_gps,
   (f.gps_session AND NOT f.report_exists) gps_without_report,
   (NOT f.report_exists AND NOT f.gps_session) no_evidence
  FROM facts f WHERE f.work_date BETWEEN p_from AND p_to
    AND f.workday_status IS DISTINCT FROM 'active'
 ),
 live_stops AS MATERIALIZED (
  SELECT d.id workday_id,d.work_date,d.manager_name,
    (s->>'seq')::integer stop_seq,
    coalesce(nullif(s->>'minutes','')::numeric,0) minutes,
    s->>'start_at' start_at,s->>'end_at' end_at,
    s->>'classification' original_class,
    CASE WHEN s->>'classification'='technical' THEN 'unidentified'
     ELSE coalesce(s->>'classification','unclassified') END stop_class,
     s->>'matched_client_name' matched_client,
    rev.action review_action,rev.comment review_comment,rev.due_date review_due,
    rev.created_at review_at
  FROM days d CROSS JOIN LATERAL
    jsonb_array_elements(public.gps_director360_classify_stops_v20261106(d.id)) s
  LEFT JOIN LATERAL (
    SELECT action,comment,due_date,created_at
    FROM public.gps_director360_stop_reviews_v1 r
    WHERE r.workday_id=d.id AND r.stop_seq=(s->>'seq')::integer
    ORDER BY r.created_at DESC,r.id DESC LIMIT 1
  ) rev ON true
  WHERE d.work_date BETWEEN p_from AND p_to
    AND d.workday_status IS DISTINCT FROM 'active'
 ),
 manager_visits AS (
  SELECT manager_name,
   count(*)::integer planned,
   count(*) FILTER (WHERE report_exists)::integer reports,
   count(*) FILTER (WHERE gps_session)::integer gps_confirmed,
   count(*) FILTER (WHERE coordinates_issue)::integer coordinates_issues,
   count(*) FILTER (WHERE coordinates_missing)::integer no_coordinates,
   count(*) FILTER (WHERE coordinate_conflict)::integer coordinate_conflicts,
   count(*) FILTER (WHERE report_without_gps)::integer report_only,
   count(*) FILTER (WHERE gps_without_report)::integer gps_only,
   count(*) FILTER (WHERE no_evidence)::integer no_evidence,
   count(*) FILTER (WHERE
       (report_without_gps AND NOT coordinates_issue) OR
       gps_without_report OR
       (no_evidence AND NOT coordinates_issue))::integer attention_visits,
   count(*) FILTER(WHERE NOT coordinates_missing AND NOT coordinate_conflict)::integer geo_eligible
  FROM selected GROUP BY manager_name
 ),
 manager_stops AS (
  SELECT manager_name,
    count(*) FILTER (WHERE stop_class='unidentified' AND minutes>=5
      AND coalesce(review_action,'investigate')='investigate')::integer unidentified_stops,
    coalesce(round(sum(minutes) FILTER (
       WHERE stop_class='unidentified' AND minutes>=5
        AND coalesce(review_action,'investigate')='investigate'),0),0) unidentified_minutes,
    count(*) FILTER (WHERE stop_class='unidentified'
      AND review_action='technical_verified')::integer verified_technical,
    count(*) FILTER (WHERE stop_class='unidentified'
      AND review_action IN ('work_related','home_related','no_issue'))::integer resolved_stops,
    count(*) FILTER (WHERE stop_class='probable_tt')::integer probable_tt_stops,
    count(*) FILTER (WHERE stop_class='home')::integer home_stops,
    count(*) FILTER (WHERE stop_class='start_zone')::integer start_zone_stops,
    count(*) FILTER (WHERE stop_class IN ('planned_tt','offplan'))::integer tt_stops
  FROM live_stops GROUP BY manager_name
 ),
 manager_days AS (
  SELECT manager_name,
   count(*)::integer workdays,
   count(*) FILTER (WHERE workday_status='active')::integer active_days,
   count(*) FILTER (WHERE aggregation_status IS DISTINCT FROM 'ready'
        OR generated_at IS NULL
        OR (source_updated_at IS NOT NULL AND generated_at<source_updated_at))::integer stale_days
  FROM days WHERE work_date BETWEEN p_from AND p_to
  GROUP BY manager_name
 ),
 all_managers AS (
  SELECT coalesce(v.manager_name,s.manager_name,d.manager_name) manager_name,
   coalesce(v.planned,0) planned,coalesce(v.reports,0) reports,
   coalesce(v.gps_confirmed,0) gps_confirmed,
   coalesce(v.coordinates_issues,0) coordinates_issues,
   coalesce(v.no_coordinates,0) no_coordinates,
   coalesce(v.coordinate_conflicts,0) coordinate_conflicts,
   coalesce(v.report_only,0) report_only,
   coalesce(v.gps_only,0) gps_only,
   coalesce(v.no_evidence,0) no_evidence,
   coalesce(v.attention_visits,0) attention_visits,
   coalesce(v.geo_eligible,0) geo_eligible,
   coalesce(s.unidentified_stops,0) unidentified_stops,
   coalesce(s.unidentified_minutes,0) unidentified_minutes,
   coalesce(s.verified_technical,0) verified_technical,
   coalesce(s.resolved_stops,0) resolved_stops,
   coalesce(s.probable_tt_stops,0) probable_tt_stops,
   coalesce(s.home_stops,0) home_stops,
   coalesce(s.start_zone_stops,0) start_zone_stops,
   coalesce(s.tt_stops,0) tt_stops,
   coalesce(d.active_days,0) active_days,
   coalesce(d.stale_days,0) stale_days,
   coalesce(d.workdays,0) workdays
  FROM manager_visits v FULL OUTER JOIN manager_stops s USING(manager_name)
  FULL OUTER JOIN manager_days d USING(manager_name)
 ),
 weeks AS (
  SELECT i,(p_to-(41-7*i))::date week_from,
    (p_to-(35-7*i))::date week_to FROM generate_series(0,5) i
 ),
 week_values AS (
  SELECT wk.i,wk.week_from,wk.week_to,f.manager_name,
   count(*)::integer planned,
   count(*) FILTER (WHERE f.report_exists)::integer reports,
   count(*) FILTER (WHERE f.gps_session)::integer gps_confirmed,
   count(*) FILTER (WHERE NOT f.coordinates_missing AND NOT f.coordinate_conflict
     AND (NOT f.report_exists OR (NOT f.gps_session AND NOT f.report_within_tolerance)))::integer issues
  FROM weeks wk JOIN facts f ON f.work_date BETWEEN wk.week_from AND wk.week_to
  WHERE f.workday_status IS DISTINCT FROM 'active'
  GROUP BY wk.i,wk.week_from,wk.week_to,f.manager_name
 ),
 checked_tech AS (
  SELECT count(*)::integer confirmed FROM live_stops
  WHERE stop_class='unidentified' AND review_action='technical_verified'
 ),
 problems AS (
  SELECT 'no_coordinates' key,'Нет доверенных координат ТТ' label,
   coalesce(sum(no_coordinates),0)::integer total FROM all_managers
  UNION ALL
  SELECT 'coordinate_conflict','Конфликт геозон',
    coalesce(sum(coordinate_conflicts),0)::integer FROM all_managers
  UNION ALL
  SELECT 'report_without_gps','Отчёт без GPS-сессии',
    coalesce(sum(report_only),0)::integer FROM all_managers
  UNION ALL
  SELECT 'gps_without_report','GPS есть, отчёта нет',
    coalesce(sum(gps_only),0)::integer FROM all_managers
  UNION ALL
  SELECT 'unidentified_stops','Неопознанные стоянки (от 5 мин)',
    coalesce(sum(unidentified_stops),0)::integer FROM all_managers
  UNION ALL
  SELECT 'stale_days','Сводка устарела / не готова',
    coalesce(sum(stale_days),0)::integer FROM all_managers
 ),
 urgent AS (
  SELECT * FROM all_managers
  ORDER BY attention_visits DESC,unidentified_stops DESC,manager_name LIMIT 1
 )
 SELECT jsonb_build_object(
  'version','gps-director360-evidence-v2',
  'period',jsonb_build_object('from',p_from,'to',p_to,'manager',v_manager),
  'evidence',jsonb_build_object(
    'active_workdays','Текущий незавершённый рабочий день отдельно и не входит в KPI просрочек',
    'coordinates','Отсутствие эталонных координат ТТ является задачей геопривязки, а не нарушением менеджера',
    'probable','Вероятная ТТ по стоянке и отчёту не является GPS-подтверждённым визитом',
    'gps','Независимая GPS-сессия: минимум две минуты в геозоне ТТ; отчёт и visited не являются доказательством GPS',
    'stops','Неопознанная стоянка не равна подтверждённой технической остановке',
    'historical','Исходные треки, планы, посещения и решения не изменяются',
    'overlap','Категории проблем могут пересекаться, складывать их между собой нельзя'),
  'kpi',(SELECT jsonb_build_object(
    'planned',coalesce(sum(planned),0),
    'reports',coalesce(sum(reports),0),
    'gps_confirmed',coalesce(sum(gps_confirmed),0),
    'geo_eligible',coalesce(sum(geo_eligible),0),
    'active_planned',(SELECT count(*) FROM facts WHERE
      workday_status='active' AND work_date BETWEEN p_from AND p_to),
    'active_reports',(SELECT count(*) FROM facts WHERE
      workday_status='active' AND report_exists AND work_date BETWEEN p_from AND p_to),
    'active_no_geo',(SELECT count(*) FROM facts WHERE
      workday_status='active' AND coordinates_missing AND work_date BETWEEN p_from AND p_to),
    'review',coalesce(sum(attention_visits),0),
    'review_is_not_violation',true,
    'no_coordinates',coalesce(sum(no_coordinates),0),
    'coordinate_conflicts',coalesce(sum(coordinate_conflicts),0),
    'report_only',coalesce(sum(report_only),0),
    'gps_only',coalesce(sum(gps_only),0),
    'unidentified_stops',coalesce(sum(unidentified_stops),0),
    'probable_tt_stops',coalesce(sum(probable_tt_stops),0),
    'unidentified_minutes',coalesce(sum(unidentified_minutes),0),
    'resolved_stops',coalesce(sum(resolved_stops),0),
    'verified_technical',(SELECT confirmed FROM checked_tech),
    'active_days',coalesce(sum(active_days),0),
    'stale_days',coalesce(sum(stale_days),0),
    'workdays',coalesce(sum(workdays),0)
    ) FROM all_managers),
  'managers',coalesce((
    SELECT jsonb_agg(to_jsonb(m) ORDER BY m.manager_name)
    FROM all_managers m),'[]'::jsonb),
  'weeks',coalesce((
    SELECT jsonb_agg(jsonb_build_object('start',week_from,'end',week_to,
      'manager',manager_name,'planned',planned,'reports',reports,
      'gps_confirmed',gps_confirmed,'issues',issues)
    ORDER BY i,manager_name) FROM week_values),'[]'::jsonb),
  'problems',coalesce((
    SELECT jsonb_agg(jsonb_build_object('key',key,'label',label,'count',total)
    ORDER BY total DESC,key) FROM problems),'[]'::jsonb),
  'urgent',(SELECT jsonb_build_object('manager',manager_name,
      'review',attention_visits,'unidentified',unidentified_stops,
      'no_coordinates',no_coordinates,'stale_days',stale_days)
    FROM urgent),
  'cases',coalesce((
    SELECT jsonb_agg(jsonb_build_object(
     'route_plan_id',route_plan_id,'workday_id',workday_id,
     'date',work_date,'manager',manager_name,'client',client_name,
     'city',city,'address',address,'report_exists',report_exists,
     'gps_confirmed',gps_session,'coordinate_missing',coordinates_missing,
     'coordinate_conflict',coordinate_conflict,
     'actual_minutes',actual_minutes,'day_active',workday_status='active',
     'issue',CASE WHEN coordinates_issue THEN 'coords_review'
       WHEN report_without_gps THEN 'report_without_gps'
       WHEN gps_without_report THEN 'gps_without_report'
       ELSE 'no_evidence' END
    ) ORDER BY work_date DESC,manager_name,client_name)
    FROM (SELECT * FROM selected
      WHERE coordinates_issue OR report_without_gps OR gps_without_report OR no_evidence
      ORDER BY work_date DESC,manager_name,client_name LIMIT 75) sample
    ),'[]'::jsonb),
  'stops',coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'workday_id',workday_id,'date',work_date,
      'manager',manager_name,'seq',stop_seq,'minutes',minutes,
      'start_at',start_at,'end_at',end_at,
      'type',CASE WHEN review_action='technical_verified' THEN 'verified_technical'
       WHEN review_action IN ('work_related','home_related','no_issue') THEN 'resolved'
       ELSE 'unidentified' END,
      'review_action',review_action,'review_comment',review_comment,
      'review_due',review_due,'review_at',review_at,
      'reason',CASE WHEN review_action IS NULL OR review_action='investigate'
       THEN 'Нет достоверного соответствия ТТ или стартовой зоне; требуется разбор'
       ELSE 'Решение руководителя сохранено отдельно от GPS-трека' END
    ) ORDER BY minutes DESC,work_date DESC)
    FROM (SELECT * FROM live_stops
      WHERE stop_class='unidentified' AND minutes>=5
      ORDER BY minutes DESC,work_date DESC LIMIT 60) s
    ),'[]'::jsonb),
  'generated_at',now()
 ) INTO v_result;
 RETURN v_result;
END;
$function$
;


CREATE OR REPLACE FUNCTION public.crm_shelf_visit_context_v6(p_client uuid, p_route uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; history jsonb; previous jsonb; saved jsonb; point_address text; linked_history_id uuid; legal_history boolean; monthly public.crm_shelf_scans_v4; outlet_skus integer;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 linked_history_id:=(crm_private.shelf_point_history_link_v1(p_client,r)).history_client_id;
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   return jsonb_build_object('eligible',false);
 end if;
 with linked as (
   select p_client as id
   union
   select linked_history_id where linked_history_id is not null
   union
   select member.client_id from public.client360_entity_clients_v1 source
   join public.client360_entity_clients_v1 member using(entity_id)
   where source.client_id=p_client and public.crm_tasks_access_v4(member.client_id,r.manager_name)
 ), shipped as (
   select btrim(p.sku) sku, max(p.month) last_month, bool_or(p.client_id<>p_client) from_legal,
     (array_agg(nullif(btrim(p.product),'') order by p.month desc,p.product) filter (where nullif(btrim(p.product),'') is not null))[1] product
   from linked l join public.purchase_history p on p.client_id=l.id
   where p.month<=r.visit_date and p.qty>0 and nullif(btrim(p.sku),'') is not null
   group by btrim(p.sku)
 )
 select coalesce(jsonb_agg((to_jsonb(s)-'from_legal')||jsonb_build_object(
   'product',coalesce(p.product,s.product,s.sku),'category',p.category,'subgroup',p.subgroup)
   order by s.last_month desc,s.sku),'[]'::jsonb),coalesce(bool_or(s.from_legal),false)
 into history,legal_history
 from shipped s left join crm_private.sales_price_workbook_v1 p on p.sku=s.sku;

 select jsonb_build_object('items',s.items,'at',s.created_at,'note',s.merchandising_note) into saved
 from public.crm_shelf_scans_v4 s where s.client_id=p_client and s.route_id=p_route
 order by s.created_at desc,s.id desc limit 1;

 if r.physical_point_id is not null then
   select p.address into point_address from public.route_physical_points p where p.id=r.physical_point_id;
   select jsonb_build_object('items',s.items,'at',s.created_at) into previous
   from public.crm_shelf_scans_v4 s join public.route_plans past on past.id=s.route_id
   where (s.client_id in(p_client,linked_history_id) and s.physical_point_id=r.physical_point_id
       or (s.client_id=p_client and s.physical_point_id is null and linked_history_id is not null
           and (crm_private.shelf_point_history_link_v1(p_client,past)).point_id=r.physical_point_id))
     and past.visit_date<r.visit_date
     and public.crm_tasks_access_v4(s.client_id,s.manager_name)
   order by past.visit_date desc,s.created_at desc,s.id desc limit 1;
 end if;
 monthly:=crm_private.task_monthly_scan_v6(p_client,r);
 select sku_count into outlet_skus from public.clients where id=p_client;
 return jsonb_build_object('eligible',true,'excel_enabled',greatest(coalesce(outlet_skus,0),jsonb_array_length(history))>=100,'month_due',monthly.id is null,
  'monthly_at',monthly.created_at,
  'monthly_items',case when monthly.id is not null and public.crm_tasks_access_v4(monthly.client_id,monthly.manager_name)
                       then monthly.items else '[]'::jsonb end,'address',coalesce(nullif(btrim(point_address),''),r.address),'items',history,'legal_history',legal_history,'previous',previous,'saved',saved);
end $function$;




create function public.crm_shelf_price_catalog_v2(p_client uuid,p_route uuid,p_skus text[])
returns table(sku text,product text,category text,subgroup text)
language sql stable security definer set search_path='' as $$
 select valid.sku,coalesce(p.product,valid.product),p.category,coalesce(p.subgroup,valid.subgroup)
 from public.crm_shelf_catalog_v1(p_client,p_route,p_skus) valid
 left join crm_private.sales_price_workbook_v1 p on p.sku=valid.sku
$$;
revoke all on function public.crm_shelf_price_catalog_v2(uuid,uuid,text[]) from public,anon;
grant execute on function public.crm_shelf_price_catalog_v2(uuid,uuid,text[]) to authenticated;
