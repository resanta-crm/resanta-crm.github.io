create or replace function public.crm_my_mileage_track_coverage(p_workday_ids uuid[])
returns table(workday_id uuid, first_point_at timestamptz, last_point_at timestamptz, max_gap_s integer, moving_gap boolean)
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  with samples as (
    select p.workday_id, p.recorded_at, p.lat, p.lng,
           lag(p.recorded_at) over track as previous_at,
           lag(p.lat) over track as previous_lat,
           lag(p.lng) over track as previous_lng
    from public.gps_track_points p
    where p.workday_id = any(p_workday_ids)
      and (p.is_valid or p.validation_reason = 'stationary')
    window track as (partition by p.workday_id order by p.recorded_at, p.id)
  )
  select s.workday_id, min(s.recorded_at), max(s.recorded_at),
         coalesce(max(extract(epoch from s.recorded_at - s.previous_at))::integer, 0),
         coalesce(bool_or(public.gps_haversine_m(s.previous_lat, s.previous_lng, s.lat, s.lng) >= 500)
           filter (where s.recorded_at - s.previous_at >= interval '3 minutes'), false)
  from samples s
  group by s.workday_id;
$$;

revoke all on function public.crm_my_mileage_track_coverage(uuid[]) from public, anon, authenticated;
grant execute on function public.crm_my_mileage_track_coverage(uuid[]) to service_role;
