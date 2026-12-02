begin;
do $$
declare manager_id uuid; director_id uuid; workday_id uuid:=gen_random_uuid(); data jsonb; first_day jsonb;
begin
 select u.id into strict manager_id from public.users u where u.name='Руднев' and u.role='manager' and u.region='Витебск';
 select u.id into strict director_id from public.users u where lower(u.email)='payushin_ar@resanta.ru' and u.role='boss';
 perform set_config('request.jwt.claims',json_build_object('sub',manager_id,'role','authenticated')::text,true);
 begin
  perform public.crm_gps_day_review_list_v1(date '2024-11-25',date '2024-11-30','Руднев');
  raise exception 'GPS_ALLOWED_FOR_FIELD_MANAGER';
 exception when insufficient_privilege then null;
 end;
 perform set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated')::text,true);
 insert into public.route_plans(manager_name,visit_date,client_name,approved,review_status,is_office_day,planned_end)
 values('Руднев','2024-11-25','Проверка графика',true,'approved',false,'18:00'),
       ('Руднев','2024-11-26','Проверка графика',true,'approved',false,'18:00'),
       ('Руднев','2024-11-27','Офисный день',true,'approved',true,'18:00'),
       ('Руднев','2024-11-30','Суббота',true,'approved',false,'18:00');
 insert into public.gps_workdays(id,user_id,manager_name,work_date,status,started_at,ended_at,last_point_at,stop_reason)
 values(workday_id,manager_id,'Руднев','2024-11-25','completed','2024-11-25 09:00+03','2024-11-25 16:00+03','2024-11-25 15:55+03','manager_finished'),
       (gen_random_uuid(),manager_id,'Руднев','2024-11-26','completed','2024-11-26 09:00+03','2024-11-26 16:00+03',null,null),
       (gen_random_uuid(),manager_id,'Руднев','2024-11-27','completed','2024-11-27 09:00+03','2024-11-27 16:00+03',null,'manager_finished'),
       (gen_random_uuid(),manager_id,'Руднев','2024-11-30','completed','2024-11-30 09:00+03','2024-11-30 16:00+03',null,'manager_finished');
 insert into public.gps_workday_aggregates(workday_id,manager_name,work_date,workday_status,aggregation_status,source_last_point_at,planned_points)
 values(workday_id,'Руднев','2024-11-25','completed','ready','2024-11-25 15:55+03',
   '[{"state":"confirmed","stop_start_at":"2024-11-25T10:00:00+03:00"},
     {"state":"confirmed","stop_start_at":"2024-11-25T15:00:00+03:00"},
     {"state":"review","stop_start_at":"2024-11-25T15:45:00+03:00"}]')
 on conflict on constraint gps_workday_aggregates_pkey do update set
  aggregation_status=excluded.aggregation_status,source_last_point_at=excluded.source_last_point_at,
  planned_points=excluded.planned_points;
 data:=public.crm_gps_day_review_list_v1(date '2024-11-25',date '2024-11-30','Руднев');
 select x into strict first_day from jsonb_array_elements(data) x where x->>'work_date'='2024-11-25';
 if (first_day->>'early_minutes')::int is distinct from 120 or (first_day->>'confirmed_visits')::int is distinct from 2
  or (first_day->>'first_arrival')::timestamptz is distinct from timestamptz '2024-11-25 10:00+03'
  or (first_day->>'last_arrival')::timestamptz is distinct from timestamptz '2024-11-25 15:00+03'
  or (first_day->>'declared_end_at')::timestamptz is distinct from timestamptz '2024-11-25 16:00+03' then
  raise exception 'GPS_DAY_EVIDENCE_WRONG';
 end if;
 if (select count(*) from jsonb_array_elements(data) x where x->>'early_minutes' is not null)<>1 then
  raise exception 'GPS_EARLY_WITHOUT_SCHEDULE_OR_DECLARATION';
 end if;
end $$;
rollback;
