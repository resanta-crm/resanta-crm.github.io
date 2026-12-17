-- Revalidate GPS evidence in recorded-time order when an offline point arrives late.
-- The same accuracy, stationary and impossible-speed limits as the original validator apply.
create table if not exists crm_private.gps_mileage_reconciliation_v1 (
  workday_id uuid primary key,
  corrected_at timestamptz not null default now(),
  previous_distance_m numeric not null,
  corrected_distance_m numeric not null,
  previous_valid_points integer not null,
  corrected_valid_points integer not null,
  changed_points integer not null
);
create table if not exists crm_private.gps_mileage_reconciliation_points_v1 (
  point_id bigint primary key, workday_id uuid not null,
  previous_valid boolean, previous_reason text, previous_segment_m numeric,
  corrected_valid boolean, corrected_reason text, corrected_segment_m numeric
);
revoke all on crm_private.gps_mileage_reconciliation_v1,crm_private.gps_mileage_reconciliation_points_v1 from public,anon,authenticated;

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
revoke all on function crm_private.gps_reconcile_workday_v1(uuid,boolean) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.gps_validate_track_point()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_owner uuid;
  v_started timestamptz;
  v_prev public.gps_track_points%rowtype;
  v_distance double precision;
  v_seconds double precision;
  v_limit double precision;
  v_mock_setting text;
  v_elapsed_setting text;
begin
  v_mock_setting := current_setting('app.gps_mock_location', true);
  v_elapsed_setting := current_setting('app.gps_elapsed_realtime_nanos', true);

  if coalesce(v_mock_setting,'') = '1' then
    new.is_mock := true;
  end if;
  if new.elapsed_realtime_nanos is null
     and coalesce(v_elapsed_setting,'') ~ '^[0-9]+$' then
    new.elapsed_realtime_nanos := v_elapsed_setting::bigint;
  end if;

  select w.user_id, w.started_at into v_owner, v_started
  from public.gps_workdays w where w.id = new.workday_id for update;

  if v_owner is null then
    raise exception 'Рабочий день не найден';
  end if;
  if new.user_id <> v_owner then
    raise exception 'Пользователь точки не совпадает с рабочим днём';
  end if;
  if new.lat not between -90 and 90 or new.lng not between -180 and 180 then
    new.is_valid := false;
    new.validation_reason := 'invalid_coordinates';
    new.segment_m := 0;
    return new;
  end if;

  -- Android itself marked this location as a test/mock provider sample.
  -- Keep the raw point for director audit, but never use it for mileage,
  -- trusted route, physical stops or visit confirmation.
  if coalesce(new.is_mock,false) then
    new.is_valid := false;
    new.validation_reason := 'mock_location';
    new.segment_m := 0;
    return new;
  end if;

  if new.recorded_at < v_started - interval '5 minutes'
     or new.recorded_at > now() + interval '5 minutes' then
    new.is_valid := false;
    new.validation_reason := 'invalid_time';
    new.segment_m := 0;
    return new;
  end if;
  if new.accuracy is null or new.accuracy > 200 then
    new.is_valid := false;
    new.validation_reason := 'poor_accuracy';
    new.segment_m := 0;
    return new;
  end if;
  if new.speed is not null and new.speed > 60 then
    new.is_valid := false;
    new.validation_reason := 'impossible_speed';
    new.segment_m := 0;
    return new;
  end if;

  -- Multiple Android callbacks can deliver the identical location with different UUIDs.
  if exists (
    select 1 from public.gps_track_points p
    where p.workday_id=new.workday_id and p.recorded_at=new.recorded_at
      and p.lat=new.lat and p.lng=new.lng
      and (p.is_valid or p.validation_reason='stationary')
  ) then
    new.is_valid:=false; new.validation_reason:='duplicate_fix'; new.segment_m:=0; return new;
  end if;
  if exists (
    select 1 from public.gps_track_points p
    where p.workday_id=new.workday_id and p.recorded_at=new.recorded_at
      and (p.is_valid or p.validation_reason='stationary')
  ) then
    new.is_valid:=false; new.validation_reason:='non_monotonic_time'; new.segment_m:=0; return new;
  end if;

  select * into v_prev
  from public.gps_track_points p
  where p.workday_id = new.workday_id
    and p.is_valid
    and p.recorded_at < new.recorded_at
  order by p.recorded_at desc
  limit 1;

  if v_prev.id is null then
    new.is_valid := true;
    new.validation_reason := null;
    new.segment_m := 0;
    return new;
  end if;

  v_seconds := extract(epoch from (new.recorded_at-v_prev.recorded_at));
  if v_seconds <= 0 then
    new.is_valid := false;
    new.validation_reason := 'non_monotonic_time';
    new.segment_m := 0;
    return new;
  end if;

  v_distance := public.gps_haversine_m(v_prev.lat,v_prev.lng,new.lat,new.lng);
  if v_distance < 15 then
    new.is_valid := false;
    new.validation_reason := 'stationary';
    new.segment_m := 0;
    return new;
  end if;

  v_limit := greatest(250, v_seconds*60 + coalesce(new.accuracy,0) + coalesce(v_prev.accuracy,0));
  if v_distance > v_limit then
    new.is_valid := false;
    new.validation_reason := 'gps_jump';
    new.segment_m := 0;
    return new;
  end if;

  new.is_valid := true;
  new.validation_reason := null;
  new.segment_m := round(v_distance::numeric,1);
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.gps_apply_track_point()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
begin
  update public.gps_workdays w
  set raw_points = coalesce(w.raw_points,0)+1,
      valid_points = coalesce(w.valid_points,0)+case when new.is_valid then 1 else 0 end,
      total_distance_m = coalesce(w.total_distance_m,0)+case when new.is_valid then coalesce(new.segment_m,0) else 0 end,
      last_lat = case when not coalesce(new.is_mock,false) and new.accuracy is not null and new.accuracy<=200 and (w.last_point_at is null or new.recorded_at>=w.last_point_at) then new.lat else w.last_lat end,
      last_lng = case when not coalesce(new.is_mock,false) and new.accuracy is not null and new.accuracy<=200 and (w.last_point_at is null or new.recorded_at>=w.last_point_at) then new.lng else w.last_lng end,
      last_accuracy = case when not coalesce(new.is_mock,false) and new.accuracy is not null and new.accuracy<=200 and (w.last_point_at is null or new.recorded_at>=w.last_point_at) then new.accuracy else w.last_accuracy end,
      last_point_at = greatest(coalesce(w.last_point_at,new.recorded_at),new.recorded_at),
      last_sync_at = now(),
      native_tracking = case when w.status='active' then true else w.native_tracking end,
      native_last_error = null,
      updated_at = now()
  where w.id = new.workday_id;
  -- Late offline points must be evaluated against the actual chronological route.
  if (new.is_valid or new.validation_reason in ('stationary','gps_jump','non_monotonic_time')) and exists(
    select 1 from public.gps_track_points p where p.workday_id=new.workday_id and p.recorded_at>new.recorded_at
  ) then
    perform crm_private.gps_reconcile_workday_v1(new.workday_id,false);
  end if;
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.gps_ingest_my_track_point_legacy_v236429(p_point_uuid text, p_workday_id text, p_recorded_at text, p_lat double precision, p_lng double precision, p_accuracy double precision DEFAULT NULL::double precision, p_speed double precision DEFAULT NULL::double precision, p_bearing double precision DEFAULT NULL::double precision, p_altitude double precision DEFAULT NULL::double precision, p_provider text DEFAULT 'android'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_point_uuid uuid;
  v_requested_workday_id uuid;
  v_workday_id uuid;
  v_original_recorded_at timestamptz;
  v_recorded_at timestamptz;
  v_manager_name text;
  v_workday_date date;
  v_started_at timestamptz;
  v_ended_at timestamptz;
  v_candidate_at timestamptz;
  v_prev_at timestamptz;
  v_first_workday date;
  v_candidate_count integer := 0;
  v_remapped boolean := false;
  v_time_repaired boolean := false;
  v_repair_mode text := null;
  v_columns text := 'point_uuid, workday_id, recorded_at, lat, lng';
  v_values text := '$1, $2, $3, $4, $5';
  v_rows integer := 0;
  v_provider text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Требуется активная авторизация CRM'
      USING ERRCODE = '28000';
  END IF;

  BEGIN
    v_point_uuid := p_point_uuid::uuid;
    v_requested_workday_id := p_workday_id::uuid;
    v_original_recorded_at := p_recorded_at::timestamptz;
    v_recorded_at := v_original_recorded_at;
  EXCEPTION WHEN OTHERS THEN
    RAISE EXCEPTION 'Некорректный идентификатор или время GPS-точки';
  END;

  IF p_lat IS NULL OR p_lng IS NULL
     OR p_lat < -90 OR p_lat > 90
     OR p_lng < -180 OR p_lng > 180 THEN
    RAISE EXCEPTION 'Некорректные координаты GPS';
  END IF;

  /*
   * Главный источник истины для офлайн-очереди — workday_id, который Android
   * сохраняет вместе с каждой точкой. Старые версии службы могли повредить
   * календарную дату recorded_at, поэтому валидный принадлежащий пользователю
   * workday_id не отбрасываем только из-за битой даты.
   */
  SELECT w.id, w.manager_name, w.work_date, w.started_at, w.ended_at
    INTO v_workday_id, v_manager_name, v_workday_date, v_started_at, v_ended_at
  FROM public.gps_workdays w
  WHERE w.id = v_requested_workday_id
    AND w.user_id = v_user_id
  LIMIT 1;

  IF FOUND THEN
    /* Нормальная точка — ничего не меняем. */
    IF v_recorded_at >= v_started_at - interval '2 hours'
       AND v_recorded_at <= COALESCE(v_ended_at, now()) + interval '2 hours' THEN
      NULL;
    ELSE
      /*
       * Сначала пробуем сохранить реальное время суток и заменить только
       * повреждённую календарную дату на дату рабочего дня.
       */
      v_candidate_at := (
        v_workday_date::timestamp
        + (v_original_recorded_at AT TIME ZONE 'Europe/Minsk')::time
      ) AT TIME ZONE 'Europe/Minsk';

      IF v_candidate_at >= v_started_at - interval '2 hours'
         AND v_candidate_at <= COALESCE(v_ended_at, now()) + interval '2 hours' THEN
        v_recorded_at := v_candidate_at;
        v_time_repaired := true;
        v_repair_mode := 'workday_date_keep_clock';
      ELSE
        /*
         * Если старая служба повредила и дату, и часы, восстанавливаем порядок
         * FIFO очереди с штатным шагом записи 30 секунд. Для завершённого дня
         * не выходим за ended_at; для активного — не выходим в будущее.
         */
        SELECT max(p.recorded_at)
          INTO v_prev_at
        FROM public.gps_track_points p
        WHERE p.workday_id = v_workday_id;

        v_candidate_at := COALESCE(v_prev_at + interval '30 seconds', v_started_at);

        IF v_candidate_at <= COALESCE(v_ended_at, now()) + interval '5 minutes' THEN
          v_recorded_at := v_candidate_at;
          v_time_repaired := true;
          v_repair_mode := 'fifo_30s_rebuild';
        ELSE
          RETURN jsonb_build_object(
            'ok', true,
            'inserted', false,
            'discarded', true,
            'reason', 'broken_time_outside_workday',
            'point_uuid', v_point_uuid,
            'requested_workday_id', v_requested_workday_id,
            'workday_id', v_workday_id,
            'recorded_at_original', v_original_recorded_at
          );
        END IF;
      END IF;
    END IF;
  ELSE
    /*
     * Старый безопасный fallback: если workday_id устарел, ищем единственный
     * рабочий день по корректной дате/времени точки.
     */
    SELECT count(*)
      INTO v_candidate_count
    FROM public.gps_workdays w
    WHERE w.user_id = v_user_id
      AND w.work_date = (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date
      AND v_recorded_at >= w.started_at - interval '2 hours'
      AND v_recorded_at <= COALESCE(w.ended_at, now()) + interval '2 hours';

    IF v_candidate_count = 1 THEN
      SELECT w.id, w.manager_name, w.work_date, w.started_at, w.ended_at
        INTO v_workday_id, v_manager_name, v_workday_date, v_started_at, v_ended_at
      FROM public.gps_workdays w
      WHERE w.user_id = v_user_id
        AND w.work_date = (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date
        AND v_recorded_at >= w.started_at - interval '2 hours'
        AND v_recorded_at <= COALESCE(w.ended_at, now()) + interval '2 hours'
      ORDER BY w.started_at DESC
      LIMIT 1;
      v_remapped := true;
    ELSE
      SELECT count(*)
        INTO v_candidate_count
      FROM public.gps_workdays w
      WHERE w.user_id = v_user_id
        AND w.work_date = (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date;

      IF v_candidate_count = 1 THEN
        SELECT w.id, w.manager_name, w.work_date, w.started_at, w.ended_at
          INTO v_workday_id, v_manager_name, v_workday_date, v_started_at, v_ended_at
        FROM public.gps_workdays w
        WHERE w.user_id = v_user_id
          AND w.work_date = (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date
        ORDER BY w.started_at DESC
        LIMIT 1;
        v_remapped := true;
      ELSE
        /*
         * Полностью осиротевший древний мусор из локальной очереди не должен
         * навечно блокировать более новые точки. Удаляем его логически только
         * если дата заведомо старше первого GPS-рабочего дня этого пользователя.
         */
        SELECT min(w.work_date)
          INTO v_first_workday
        FROM public.gps_workdays w
        WHERE w.user_id = v_user_id;

        IF v_first_workday IS NOT NULL
           AND (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date < v_first_workday THEN
          RETURN jsonb_build_object(
            'ok', true,
            'inserted', false,
            'discarded', true,
            'reason', 'orphan_point_before_first_workday',
            'point_uuid', v_point_uuid,
            'requested_workday_id', v_requested_workday_id,
            'recorded_at_original', v_original_recorded_at
          );
        END IF;

        RAISE EXCEPTION
          'Не удалось безопасно сопоставить GPS-точку за %: рабочих дней найдено %',
          (v_recorded_at AT TIME ZONE 'Europe/Minsk')::date,
          v_candidate_count;
      END IF;
    END IF;
  END IF;

  v_provider := COALESCE(NULLIF(trim(p_provider), ''), 'android');
  IF v_time_repaired THEN
    v_provider := left(v_provider || '_time_repaired', 80);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='user_id'
  ) THEN
    v_columns := v_columns || ', user_id';
    v_values := v_values || ', $6';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='manager_name'
  ) THEN
    v_columns := v_columns || ', manager_name';
    v_values := v_values || ', $7';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='accuracy'
  ) THEN
    v_columns := v_columns || ', accuracy';
    v_values := v_values || ', $8';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='speed'
  ) THEN
    v_columns := v_columns || ', speed';
    v_values := v_values || ', $9';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='bearing'
  ) THEN
    v_columns := v_columns || ', bearing';
    v_values := v_values || ', $10';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='altitude'
  ) THEN
    v_columns := v_columns || ', altitude';
    v_values := v_values || ', $11';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='gps_track_points' AND column_name='provider'
  ) THEN
    v_columns := v_columns || ', provider';
    v_values := v_values || ', $12';
  END IF;

  EXECUTE format(
    'insert into public.gps_track_points (%s) '
    || 'select %s '
    || 'where not exists ('
    || 'select 1 from public.gps_track_points where point_uuid = $1'
    || ') on conflict (point_uuid) do nothing',
    v_columns,
    v_values
  )
  USING
    v_point_uuid,
    v_workday_id,
    v_recorded_at,
    p_lat,
    p_lng,
    v_user_id,
    v_manager_name,
    CASE WHEN p_accuracy IS NULL OR p_accuracy < 0 THEN NULL ELSE p_accuracy END,
    CASE WHEN p_speed IS NULL OR p_speed < 0 THEN NULL ELSE p_speed END,
    p_bearing,
    p_altitude,
    v_provider;

  GET DIAGNOSTICS v_rows = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'inserted', (v_rows > 0),
    'discarded', false,
    'point_uuid', v_point_uuid,
    'requested_workday_id', v_requested_workday_id,
    'workday_id', v_workday_id,
    'remapped', v_remapped,
    'time_repaired', v_time_repaired,
    'repair_mode', v_repair_mode,
    'recorded_at_original', v_original_recorded_at,
    'recorded_at_used', v_recorded_at
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION crm_private.gps_display_points_v1(p_workday uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 select coalesce(jsonb_agg(jsonb_build_object(
   't',p.recorded_at,'lat',p.lat,'lng',p.lng,'accuracy',p.accuracy,'valid',true
 ) order by p.recorded_at,p.id),'[]'::jsonb)
 from public.gps_track_points p join public.gps_workdays w on p.workday_id=w.id and p.user_id=w.user_id
 where w.id=p_workday and (p.is_valid or p.validation_reason='stationary') and not coalesce(p.is_mock,false)
  and p.accuracy between 0 and 200 and p.recorded_at between w.started_at and coalesce(w.ended_at,now())
$function$
;
