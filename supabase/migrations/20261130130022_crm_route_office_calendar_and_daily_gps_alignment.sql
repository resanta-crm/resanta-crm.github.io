CREATE OR REPLACE FUNCTION public.gps_get_control_workdays_director_v2362(p_date date, p_manager text DEFAULT NULL::text, p_status text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
declare
  v_result jsonb;
begin
  if not public.gps_has_control_access() then
    raise exception 'Нет доступа к GPS-контролю' using errcode='42501';
  end if;

  with work as (
    select w.*
    from public.gps_workdays w
    where w.work_date=p_date
      and (p_manager is null or p_manager='' or p_manager='all' or w.manager_name=p_manager)
      and (p_status is null or p_status='' or p_status='all' or w.status=p_status)
  ),
  facts as materialized (
    select f.* from work w cross join lateral public.gps_workday_visit_facts_v236421(w.id) f
  ),
  day_reports as materialized (
    select w.id workday_id,v.id,v.client_id,v.route_plan_id,v.created_at,v.gps_status,v.gps_distance,
      v.gps_lat,v.gps_lng,crm_private.gps_report_route_v1(v) approved_plan
    from work w join public.visits v on v.date=w.work_date
     and coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))=w.manager_name
     and not coalesce(v.is_duplicate,false)
  ),
  plan_rows as (
    select
      w.id as workday_id,
      r.id as route_plan_id,
      r.client_id,
      r.client_name,
      f.trusted_lat as ref_lat,
      f.trusted_lng as ref_lng,
      (
        coalesce(r.visited,false)
        or coalesce(r.link_status,'') in ('verified_visit','verified_visit_gps','boss_confirmed_gps_review')
        or exists (
          select 1
          from day_reports v where v.workday_id=w.id and v.approved_plan=r.id
        )
      ) as visited
    from work w
    join public.route_plans r
      on r.manager_name=w.manager_name
     and r.visit_date=w.work_date
     and coalesce(r.removed,false)=false
     and (r.approved or r.review_status='approved') and not coalesce(r.is_office_day,false)
    left join facts f on f.workday_id=w.id and f.route_plan_id=r.id
  ),
  plan_counts as (
    select
      workday_id,
      count(*)::int as planned_count,
      count(*) filter(where visited)::int as plan_visited_count
    from plan_rows
    group by workday_id
  ),
  visit_rows as (
    select distinct on (v.workday_id,coalesce(v.approved_plan,v.id))
      v.*,coalesce(c.name,'Визит вне плана') client_name,
      f.trusted_lat,f.trusted_lng,f.coordinate_conflict,f.actual_arrival_at,
      crm_private.gps_report_distance_v1(v.id,f.trusted_lat,f.trusted_lng,f.coordinate_source,f.coordinate_conflict) distance_to_tt
    from day_reports v left join public.clients c on c.id=v.client_id
    left join facts f on f.workday_id=v.workday_id and f.route_plan_id=v.approved_plan
    order by v.workday_id,coalesce(v.approved_plan,v.id),
      (f.visit_id=v.id) desc nulls last,v.created_at desc,v.id
  ),
  offplan as (
    select v.* from visit_rows v where v.approved_plan is null
  ),
  visit_counts as (
    select
      w.id as workday_id,
      coalesce((select count(*) from offplan o where o.workday_id=w.id),0)::int as offplan_count,
      coalesce((
        select count(*)
        from visit_rows v
        where v.workday_id=w.id
          and case when v.approved_plan is null then
            lower(coalesce(v.gps_status,''))<>'confirmed' or coalesce(v.gps_distance,0)>500
          else v.trusted_lat is null or v.trusted_lng is null or coalesce(v.coordinate_conflict,false)
            or (v.actual_arrival_at is null and (v.distance_to_tt is null or v.distance_to_tt>500))
            or v.distance_to_tt>500 end
      ),0)::int as gps_warning_count
    from work w
  ),
  nearest as (
    select
      w.id as workday_id,
      n.client_name,
      n.distance_m
    from work w
    left join lateral (
      select q.client_name,q.distance_m
      from (
        select
          p.client_name,
          public.gps_haversine_m(w.last_lat,w.last_lng,p.ref_lat,p.ref_lng) as distance_m
        from plan_rows p
        where p.workday_id=w.id
          and w.last_lat is not null and w.last_lng is not null
          and p.ref_lat is not null and p.ref_lng is not null
        union all
        select
          v.client_name,
          public.gps_haversine_m(w.last_lat,w.last_lng,v.gps_lat,v.gps_lng) as distance_m
        from visit_rows v
        where v.workday_id=w.id
          and w.last_lat is not null and w.last_lng is not null
          and v.gps_lat is not null and v.gps_lng is not null
      ) q
      where q.distance_m is not null
      order by q.distance_m
      limit 1
    ) n on true
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id',w.id,
        'manager_name',w.manager_name,
        'work_date',w.work_date,
        'status',w.status,
        'started_at',w.started_at,
        'ended_at',w.ended_at,
        'last_lat',w.last_lat,
        'last_lng',w.last_lng,
        'last_accuracy',w.last_accuracy,
        'last_point_at',w.last_point_at,
        'last_sync_at',w.last_sync_at,
        'native_tracking',w.native_tracking,
        'native_last_error',w.native_last_error,
        'total_distance_m',coalesce(w.total_distance_m,0),
        'planned_count',coalesce(pc.planned_count,0),
        'plan_visited_count',coalesce(pc.plan_visited_count,0),
        'plan_pending_count',greatest(0,coalesce(pc.planned_count,0)-coalesce(pc.plan_visited_count,0)),
        'offplan_count',coalesce(vc.offplan_count,0),
        'visit_total',coalesce(pc.plan_visited_count,0)+coalesce(vc.offplan_count,0),
        'gps_warning_count',coalesce(vc.gps_warning_count,0),
        'near_client_name',case when coalesce(n.distance_m,999999)<=500 then n.client_name else null end,
        'near_client_distance_m',case when coalesce(n.distance_m,999999)<=500 then round(n.distance_m::numeric,0) else null end,
        'director_version','v23.6.2'
      )
      order by w.started_at desc
    ),
    '[]'::jsonb
  )
  into v_result
  from work w
  left join plan_counts pc on pc.workday_id=w.id
  left join visit_counts vc on vc.workday_id=w.id
  left join nearest n on n.workday_id=w.id;

  return v_result;
end;
$function$;

-- Register a director-declared office day from the calendar without replacing visit history.
create function public.crm_route_mark_office_v1(p_manager text,p_day date,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare before_day jsonb; after_day jsonb; existing public.route_plans; actor text; result jsonb; uid uuid:=auth.uid();
begin
 if p_request is null then raise exception 'ROUTE_REQUEST_REQUIRED';end if;
 before_day:=public.crm_route_day_v1('read',p_manager,p_day);
 select name into actor from public.users where id=uid;
 select c.result into result from public.crm_route_changes_v1 c
 where c.request_id=p_request and c.actor_id=uid and c.manager_name=p_manager and c.route_date=p_day
   and c.action='save' and c.result->>'office_confirmation'='true';
 if found then return result;end if;
 if exists(select 1 from public.route_plans r where r.manager_name=p_manager and r.visit_date=p_day
    and (not coalesce(r.removed,false) and not coalesce(r.is_office_day,false)
         or coalesce(r.visited,false) or r.linked_visit_id is not null))
  or exists(select 1 from public.visits v where v.date=p_day and not coalesce(v.is_duplicate,false)
    and coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))=p_manager
    and lower(btrim(coalesce(v.result,''))) not in ('call','phone','звонок','📞 звонок'))
 then raise exception 'ROUTE_OFFICE_HAS_VISITS';end if;
 select * into existing from public.route_plans r where r.manager_name=p_manager and r.visit_date=p_day
   and not coalesce(r.removed,false) and coalesce(r.is_office_day,false) order by r.id limit 1;
 if not found then
  insert into public.route_plans(manager_name,visit_date,generated_month,client_name,is_office_day,is_network_point,
    approved,review_status,removed,visited,approved_by,approved_at,sort_order,source,route_version,planned_start,planned_end,planned_minutes)
  values(p_manager,p_day,to_char(p_day,'YYYY-MM'),'Офисный день',true,false,true,'approved',false,false,actor,now(),0,
    'boss_office_day_v1','atomic-v1','09:00:00','18:00:00',540);
 end if;
 after_day:=public.crm_route_day_v1('read',p_manager,p_day);
 result:=jsonb_build_object('ok',true,'date',p_day,'rows',after_day->'rows','office_confirmation',true);
 insert into public.crm_route_changes_v1(request_id,actor_id,manager_name,route_date,action,before_rows,after_rows,result)
 values(p_request,uid,p_manager,p_day,'save',before_day->'rows',after_day->'rows',result);
 return result;
end $$;
revoke all on function public.crm_route_mark_office_v1(text,date,uuid) from public,anon;
grant execute on function public.crm_route_mark_office_v1(text,date,uuid) to authenticated;

