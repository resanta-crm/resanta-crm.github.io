-- Run after the GPS chronological mileage migrations against a disposable or rollback-only fixture.
begin;
do $test$
declare
  u uuid; day_id uuid:=gen_random_uuid(); start_at timestamptz:=now()-interval '2 hours';
  actual numeric; expected numeric; dup_count int; latest record;
begin
  select id into u from public.users where role='manager' and region='Витебск' limit 1;
  insert into public.gps_workdays(id,user_id,manager_name,work_date,status,started_at,ended_at)
    values(day_id,u,'GPS regression fixture',current_date,'completed',start_at,start_at+interval '1 hour');
  insert into public.gps_track_points(point_uuid,workday_id,user_id,manager_name,recorded_at,lat,lng,accuracy,speed,provider)
    values(gen_random_uuid(),day_id,u,'GPS regression fixture',start_at+interval '1 minute',52,30,3,20,'gps'),
          (gen_random_uuid(),day_id,u,'GPS regression fixture',start_at+interval '2 minute',52,30.012,3,20,'gps');
  insert into public.gps_track_points(point_uuid,workday_id,user_id,manager_name,recorded_at,lat,lng,accuracy,speed,provider)
    values(gen_random_uuid(),day_id,u,'GPS regression fixture',start_at+interval '2 minute',52,30.012,3,20,'gps'),
          (gen_random_uuid(),day_id,u,'GPS regression fixture',start_at+interval '90 seconds',52.003,30.006,3,20,'gps');
  select total_distance_m into actual from public.gps_workdays where id=day_id;
  expected:=round(public.gps_haversine_m(52,30,52.003,30.006)::numeric,1)+round(public.gps_haversine_m(52.003,30.006,52,30.012)::numeric,1);
  if actual<>expected then raise exception 'Incorrect distance % expected %',actual,expected; end if;
  select count(*) into dup_count from public.gps_track_points where workday_id=day_id and validation_reason='duplicate_fix' and segment_m=0;
  if dup_count<>1 then raise exception 'Duplicate not suppressed'; end if;
  select last_lat,last_lng,last_point_at,valid_points,raw_points into latest from gps_workdays where id=day_id;
  if latest.last_lat<>52 or latest.last_lng<>30.012 or latest.last_point_at<>start_at+interval '2 minute' or latest.valid_points<>3 or latest.raw_points<>4 then raise exception 'GPS workday state invalid: %',latest; end if;
end $test$;
rollback;
