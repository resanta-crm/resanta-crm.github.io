-- All fixture visits, route points and follow-ups are rolled back.
begin;
create temp table visit_desk_fixture(client_id uuid,route_id uuid,next_route_id uuid,other_route_id uuid,visit_id uuid,
  followup_id uuid,manager_id uuid,director_id uuid,other_id uuid,scan_id uuid,assign_request uuid,day date);
insert into visit_desk_fixture select gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),null,
  (select id from public.users where role='manager' and region='Витебск' and name='Руднев' order by id limit 1),
  (select id from public.users where role='boss' and region in ('Витебск','Все филиалы') order by (region='Витебск') desc,id limit 1),
  (select id from public.users where role='manager' and region='Витебск' and name='Ачинович' order by id limit 1),
  gen_random_uuid(),gen_random_uuid(),(now() at time zone 'Europe/Minsk')::date;
insert into public.clients(id,name,region,manager_name,role_type,client_status)
select client_id,'Тест разбора визита','Витебск','Руднев','AAA','Рабочий' from visit_desk_fixture;
insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
select point.id, f.client_id,'Тест разбора визита','Руднев',f.day+point.day_offset,
  'Витебск',point.address,true,'approved'
from visit_desk_fixture f cross join lateral
  (values(f.route_id,-1,'Тестовая улица 10'),(f.next_route_id,1,'Тестовая улица 10'),(f.other_route_id,1,'Тестовая улица 25')) point(id,day_offset,address);
insert into public.visits(id,client_id,manager_id,manager_name,date,result,route_plan_id)
select visit_id,client_id,manager_id,'Руднев',day-1,'Переговоры',null from visit_desk_fixture;
insert into public.crm_shelf_scans_v4(id,client_id,route_id,created_by,manager_name,items)
select scan_id,client_id,route_id,manager_id,'Руднев',
  '[{"sku":"fixture-absent","status":"not_in_stock","reserve_qty":0},{"sku":"fixture-reserve","status":"not_in_stock","reserve_qty":2},{"sku":"fixture-stock","status":"in_stock","shelf_qty":3}]'
from visit_desk_fixture;
grant select,update on visit_desk_fixture to authenticated;
select set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated')::text,true) from visit_desk_fixture;
set local role authenticated;
do $$
declare f visit_desk_fixture; result jsonb; evidence jsonb;
begin
 select * into f from visit_desk_fixture;
 evidence:=public.crm_visit_desk_evidence_v1(f.day-5,f.day);
 if not exists(select from jsonb_array_elements(evidence->'growth') row
   where row->>'source_id'=f.scan_id::text and jsonb_array_length(row->'items')=1 and row->'items'->0->>'sku'='fixture-absent')
 then raise exception 'SHELF_EVIDENCE_INCORRECT'; end if;
 result:=public.crm_visit_desk_assign_v1('visit',f.visit_id,'next_contact',f.client_id,'Согласовать повторный контакт',f.day+2,null,f.assign_request);
 if result->>'state'<>'assigned' or result->>'route_id' is distinct from f.route_id::text then raise exception 'VISIT_ASSIGNMENT_NOT_LINKED'; end if;
 if result is distinct from public.crm_visit_desk_assign_v1('visit',f.visit_id,'next_contact',f.client_id,'Согласовать повторный контакт',f.day+2,null,f.assign_request)
 then raise exception 'ASSIGNMENT_RETRY_NOT_IDEMPOTENT'; end if;
 update visit_desk_fixture set followup_id=(result->>'id')::uuid;
end $$;
reset role;
select set_config('request.jwt.claims',json_build_object('sub',other_id,'role','authenticated')::text,true) from visit_desk_fixture;
set local role authenticated;
do $$
declare f visit_desk_fixture;
begin
 select * into f from visit_desk_fixture;
 if jsonb_array_length(public.crm_visit_desk_list_v1(null,f.client_id))<>0 then raise exception 'OTHER_MANAGER_CAN_READ'; end if;
 begin
  perform public.crm_visit_desk_respond_v1(f.followup_id,1,gen_random_uuid(),'report','Переговоры','Итог переговоров','Позвонить клиенту',f.day+3);
  raise exception 'OTHER_MANAGER_CAN_REPORT';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
select set_config('request.jwt.claims',json_build_object('sub',manager_id,'role','authenticated')::text,true) from visit_desk_fixture;
set local role authenticated;
do $$
declare f visit_desk_fixture; result jsonb;
begin
 select * into f from visit_desk_fixture;
 if public.crm_visit_desk_list_v1(f.route_id,f.client_id)->0->>'id' is distinct from f.followup_id::text
   or public.crm_visit_desk_list_v1(f.next_route_id,f.client_id)->0->>'id' is distinct from f.followup_id::text
 then raise exception 'ASSIGNMENT_MISSING_FROM_POINT'; end if;
 if jsonb_array_length(public.crm_visit_desk_list_v1(f.other_route_id,f.client_id))<>0 then raise exception 'ASSIGNMENT_LEAKS_TO_OTHER_POINT'; end if;
 result:=public.crm_visit_desk_respond_v1(f.followup_id,1,gen_random_uuid(),'report','Переговоры','Согласован повторный звонок','Позвонить клиенту',f.day+3);
 if result->>'state'<>'reported' or result->>'report_date' is distinct from (f.day+3)::text then raise exception 'REPORT_NOT_SAVED'; end if;
 begin
  perform public.crm_visit_desk_respond_v1(f.followup_id,1,gen_random_uuid(),'report','Переговоры','Устаревшая запись','Позвонить клиенту',f.day+3);
  raise exception 'STALE_REPORT_ACCEPTED';
 exception when raise_exception then if sqlerrm<>'VISIT_DESK_CHANGED' then raise; end if;
 end;
end $$;
reset role;
select set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated')::text,true) from visit_desk_fixture;
set local role authenticated;
do $$
declare f visit_desk_fixture;
begin
 select * into f from visit_desk_fixture;
 if public.crm_visit_desk_respond_v1(f.followup_id,2,gen_random_uuid(),'accept')->>'state'<>'accepted' then raise exception 'REPORT_NOT_ACCEPTED'; end if;
 if public.crm_visit_desk_list_v1(null,f.client_id)->0->>'state'<>'accepted' then raise exception 'ACCEPTED_ITEM_MISSING_FROM_HISTORY'; end if;
end $$;
reset role;
do $$
declare f visit_desk_fixture;
begin
 select * into f from visit_desk_fixture;
 if (select array_agg(action order by revision) from crm_private.visit_followup_events_v1 where followup_id=f.followup_id)
   is distinct from array['assign','report','accept'] then raise exception 'AUDIT_TRAIL_INCORRECT'; end if;
 if (select result from public.visits where id=f.visit_id) is distinct from 'Переговоры'
   or exists(select from public.tasks where client_id=f.client_id) then raise exception 'VISIT_OR_SALES_TASK_CHANGED'; end if;
end $$;
select 'PASS: assignments, point scope, shelf evidence, retries, conflicts, role restrictions and audit trail' result;
rollback;
