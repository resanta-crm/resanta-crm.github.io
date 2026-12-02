-- Director day review: separate route schedule, verified arrivals and declared day end.
create or replace function public.crm_gps_day_review_list_v1(p_from date,p_to date,p_manager text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.gps_has_control_access() then
  raise exception 'GPS_DAY_FORBIDDEN' using errcode='42501';
 end if;
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>41 or p_to>timezone('Europe/Minsk',now())::date then
  raise exception 'GPS_DAY_RANGE' using errcode='22023';
 end if;

 with days as materialized (
  select d.* from crm_private.gps_days_for_review_v1(p_from,p_to) d
  where p_manager is null or p_manager='all' or d.manager=p_manager
 ), evidence as (
  select d.*,s.office_day,
   case when not s.office_day and extract(isodow from d.work_date)<6
        then (d.work_date+s.end_time) at time zone 'Europe/Minsk' end scheduled_end_at,
   w.started_at as gps_started_at,
   case when not d.active and w.status='completed' and w.stop_reason='manager_finished'
          and w.ended_at>=w.started_at and timezone('Europe/Minsk',w.ended_at)::date=d.work_date
        then w.ended_at end declared_end_at,
   p.first_arrival,p.last_arrival,p.confirmed_visits
  from days d
  left join public.gps_workdays w on w.id=d.workday_id
  left join public.gps_workday_aggregates g on g.workday_id=w.id and g.aggregation_status='ready'
    and g.source_last_point_at is not distinct from w.last_point_at
  left join lateral (
   select coalesce(bool_or(r.is_office_day),false) office_day,
    max(r.planned_end) filter(where not coalesce(r.is_office_day,false)) end_time
   from public.route_plans r
   where r.manager_name=d.manager and r.visit_date=d.work_date
     and (r.approved or r.review_status='approved') and not coalesce(r.removed,false)
  ) s on true
  left join lateral (
   select min(arrival) first_arrival,max(arrival) last_arrival,count(*)::integer confirmed_visits
   from (
    select case when p.item->>'stop_start_at' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}T'
                then (p.item->>'stop_start_at')::timestamptz end arrival
    from jsonb_array_elements(case when jsonb_typeof(g.planned_points)='array'
          then g.planned_points else '[]'::jsonb end) p(item)
    where p.item->>'state'='confirmed'
   ) verified
   where timezone('Europe/Minsk',arrival)::date=d.work_date and arrival>=w.started_at
     and (w.ended_at is null or arrival<=w.ended_at)
  ) p on true
 )
 select coalesce(jsonb_agg(to_jsonb(d)||jsonb_build_object(
   'review',to_jsonb(r)-'request_id'-'actor_id','reviewer',u.name,
   'early_minutes',case when d.declared_end_at<d.scheduled_end_at
     then ceil(extract(epoch from (d.scheduled_end_at-d.declared_end_at))/60)::integer end)
   order by d.work_date desc,d.manager),'[]'::jsonb)
 into result
 from evidence d
 left join lateral (
  select * from crm_private.gps_day_reviews_v1 x where x.manager_id=d.manager_id and x.review_day=d.work_date
  order by x.created_at desc,x.id desc limit 1
 ) r on true
 left join public.users u on u.id=r.actor_id;
 return result;
end $$;
