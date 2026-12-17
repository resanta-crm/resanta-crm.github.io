create or replace function crm_private.gps_reconcile_workday_v1(p_workday uuid,p_audit boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  w public.gps_workdays%rowtype;
  p public.gps_track_points%rowtype;
  anchor public.gps_track_points%rowtype;
  seen public.gps_track_points%rowtype;
  new_valid boolean;
  new_reason text;
  new_segment numeric;
  dist double precision;
  seconds double precision;
  distance_total numeric:=0;
  valid_total integer:=0;
  raw_total integer:=0;
  changed integer:=0;
begin
  select * into w from public.gps_workdays where id=p_workday for update;
  if not found then return '{}'::jsonb; end if;
  -- A historical device-clock repair reconstructed timestamps rather than observing them.
  -- On these days remove proven duplicate mileage only; do not infer a new route order.
  if exists(select 1 from public.gps_track_points where workday_id=p_workday and provider like '%time_repaired%') then
    for p in
      select t.* from public.gps_track_points t
      join (
        select id,row_number() over(partition by recorded_at,lat,lng order by id) as rn
        from public.gps_track_points where workday_id=p_workday and is_valid
      ) d on d.id=t.id and d.rn>1
    loop
      if p_audit then
        insert into crm_private.gps_mileage_reconciliation_points_v1
          values(p.id,p_workday,p.is_valid,p.validation_reason,p.segment_m,false,'duplicate_fix',0)
          on conflict(point_id) do nothing;
      end if;
      update public.gps_track_points set is_valid=false,validation_reason='duplicate_fix',segment_m=0 where id=p.id;
      changed:=changed+1;
    end loop;
    select count(*),count(*) filter(where is_valid),coalesce(sum(segment_m) filter(where is_valid),0)
      into raw_total,valid_total,distance_total from public.gps_track_points where workday_id=p_workday;
  else
  for p in select * from public.gps_track_points where workday_id=p_workday order by recorded_at,id
  loop
    raw_total:=raw_total+1;
    new_valid:=p.is_valid;
    new_reason:=p.validation_reason;
    new_segment:=coalesce(p.segment_m,0);
    -- Basic quality and explicit integrity decisions are independent of arrival order.
    -- Only movement/chronology decisions are recalculated.
    if coalesce(p.is_mock,false) or p.accuracy is null or p.accuracy<0 or p.accuracy>200
       or p.lat not between -90 and 90 or p.lng not between -180 and 180
       or p.speed>60 or p.validation_reason='invalid_time' then
      new_segment:=0;
      new_valid:=false;
      new_reason:=case
        when coalesce(p.is_mock,false) then 'mock_location'
        when p.lat not between -90 and 90 or p.lng not between -180 and 180 then 'invalid_coordinates'
        when p.validation_reason='invalid_time' then 'invalid_time'
        when p.accuracy is null or p.accuracy<0 or p.accuracy>200 then 'poor_accuracy'
        else 'impossible_speed' end;
    elsif p.is_valid or p.validation_reason in ('stationary','gps_jump','non_monotonic_time','duplicate_fix') then
      new_valid:=false; new_segment:=0; new_reason:=null;
      if seen.id is not null and p.recorded_at=seen.recorded_at then
        new_reason:=case when p.lat=seen.lat and p.lng=seen.lng then 'duplicate_fix' else 'non_monotonic_time' end;
      elsif anchor.id is null then
        new_valid:=true;
      else
        seconds:=extract(epoch from p.recorded_at-anchor.recorded_at);
        dist:=public.gps_haversine_m(anchor.lat,anchor.lng,p.lat,p.lng);
        if seconds<=0 then new_reason:='non_monotonic_time';
        elsif dist<15 then new_reason:='stationary';
        elsif dist>greatest(250,seconds*60+coalesce(p.accuracy,0)+coalesce(anchor.accuracy,0)) then new_reason:='gps_jump';
        else new_valid:=true; new_segment:=round(dist::numeric,1);
        end if;
      end if;
      if new_valid then anchor:=p; seen:=p;
      elsif new_reason='stationary' then seen:=p;
      end if;
    end if;
    if new_valid then
      valid_total:=valid_total+1;
      distance_total:=distance_total+new_segment;
    end if;
    if (p.is_valid,p.validation_reason,p.segment_m) is distinct from (new_valid,new_reason,new_segment) then
      if p_audit then
        insert into crm_private.gps_mileage_reconciliation_points_v1
          values(p.id,p_workday,p.is_valid,p.validation_reason,p.segment_m,new_valid,new_reason,new_segment)
          on conflict(point_id) do nothing;
      end if;
      update public.gps_track_points set is_valid=new_valid,validation_reason=new_reason,segment_m=new_segment where id=p.id;
      changed:=changed+1;
    end if;
  end loop;
  end if;
  if p_audit and changed>0 then
    insert into crm_private.gps_mileage_reconciliation_v1(workday_id,previous_distance_m,corrected_distance_m,previous_valid_points,corrected_valid_points,changed_points)
      values(w.id,coalesce(w.total_distance_m,0),distance_total,coalesce(w.valid_points,0),valid_total,changed)
      on conflict(workday_id) do nothing;
  end if;
  update public.gps_workdays set total_distance_m=distance_total,raw_points=raw_total,valid_points=valid_total
  where id=p_workday and (total_distance_m,raw_points,valid_points) is distinct from (distance_total,raw_total,valid_total);
  return jsonb_build_object('before_m',w.total_distance_m,'after_m',distance_total,'changed',changed);
end;
$$;

CREATE OR REPLACE FUNCTION crm_private.gps_display_points_v1(p_workday uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object(
   't',p.recorded_at,'lat',p.lat,'lng',p.lng,'accuracy',p.accuracy,'valid',true,'time_repaired',coalesce(p.provider like '%time_repaired%',false)
 ) order by p.recorded_at,p.id),'[]'::jsonb)
 from public.gps_track_points p join public.gps_workdays w on p.workday_id=w.id and p.user_id=w.user_id
 where w.id=p_workday and (p.is_valid or p.validation_reason='stationary') and not coalesce(p.is_mock,false)
  and p.accuracy between 0 and 200 and p.recorded_at between w.started_at and coalesce(w.ended_at,now())
$function$
;
create or replace function public.crm_my_mileage_track_coverage(p_workday_ids uuid[])
returns table(workday_id uuid, first_point_at timestamptz, last_point_at timestamptz, max_gap_s integer, moving_gap boolean)
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  with samples as (
    select p.workday_id, p.recorded_at, p.lat, p.lng, p.provider,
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
         coalesce(bool_or(s.provider like '%time_repaired%'), false) or
         coalesce(bool_or(public.gps_haversine_m(s.previous_lat, s.previous_lng, s.lat, s.lng) >= 500)
           filter (where s.recorded_at - s.previous_at >= interval '3 minutes'), false)
  from samples s
  group by s.workday_id;
$$;

revoke all on function public.crm_my_mileage_track_coverage(uuid[]) from public, anon, authenticated;
grant execute on function public.crm_my_mileage_track_coverage(uuid[]) to service_role;
