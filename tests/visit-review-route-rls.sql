begin;
create temp table visit_review_fixture(kind text,cid uuid,rid uuid,next_route uuid,other_route uuid,tid uuid,vid uuid,request uuid,d date);
insert into visit_review_fixture
select kind,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),
 (now() at time zone 'Europe/Minsk')::date from unnest(array['potential','work','task_only']) kind;
insert into public.clients(id,name,region,manager_name,client_status)
select cid,'Тест разбора '||kind,'Витебск','Руднев',case when kind='work' then 'Рабочий' else 'Потенциальный' end
from visit_review_fixture;
insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
select x.id,f.cid,'Тест разбора '||f.kind,'Руднев',f.d+x.offset_days,'Витебск',x.address,true,'approved'
from visit_review_fixture f cross join lateral
 (values(f.rid,-2,'Тестовая 12'),(f.next_route,3,'Тестовая 12'),(f.other_route,3,'Тестовая 18')) x(id,offset_days,address);
insert into public.tasks(id,client_id,manager_name,due_date,done,review_status,title,source,text)
select tid,cid,'Руднев',d-1,false,'approved','Действие по визиту','must_list','Сверить результат' from visit_review_fixture;
insert into public.crm_task_assignments_v5(task_id,route_id,client_id,manager_name,week_start,route_day,kind,stage)
select tid,rid,cid,'Руднев',date_trunc('week',d-2)::date,d-2,case when kind='work' then 'work' else 'potential' end,
 case when kind='work' then 'shipment' else 'profile' end from visit_review_fixture;
insert into public.visits(id,client_id,manager_name,date,result,text,route_plan_id)
select vid,cid,'Руднев',d-2,'Переговоры','Исходная запись менеджера',rid::text from visit_review_fixture where kind<>'task_only';
grant select on visit_review_fixture to authenticated;
select set_config('request.jwt.claims',(select json_build_object('sub',id,'role','authenticated')::text from public.users
where role='manager' and region='Витебск' and name='Руднев' order by id limit 1),true);
set local role authenticated;
do $$
declare f visit_review_fixture;
begin
 select * into f from visit_review_fixture where kind='potential';
 begin
  perform public.crm_visit_review_save_v2(f.vid,null,'Обсудили визит','','Согласовали образец',true,gen_random_uuid());
  raise exception 'MANAGER_CLOSED';
 exception when insufficient_privilege then null; end;
 begin
  perform public.crm_task_complete_potential_v5(f.tid,'Обсудили визит','Согласовали образец',f.d,true);
  raise exception 'MANAGER_CLOSED_COMPAT';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
select set_config('request.jwt.claims',(select json_build_object('sub',id,'role','authenticated')::text from public.users
where role='boss' and region in ('Витебск','Все филиалы') order by (region='Витебск') desc,id limit 1),true);
set local role authenticated;
do $$
declare f visit_review_fixture; r jsonb; from_task jsonb; from_visit jsonb;
begin
 for f in select * from visit_review_fixture loop
  begin
   perform public.crm_visit_review_save_v2(null,f.tid,'Обсудили результат','','',true,gen_random_uuid());
   raise exception 'EMPTY_AGREEMENT_ACCEPTED';
  exception when raise_exception then if sqlerrm<>'VISIT_REVIEW_FIELDS' then raise; end if; end;
  r:=public.crm_visit_review_save_v2(null,f.tid,'Обсудили результат','Запас высокий','Договорились обсудить пробную партию',false,gen_random_uuid());
  if r->'review'->>'closed_at' is not null or (r->'task'->>'done')::boolean then raise exception 'DRAFT_CLOSED_TASK';end if;
  r:=public.crm_visit_review_save_v2(case when f.kind='potential' then f.vid end,case when f.kind<>'potential' then f.tid end,
    'Обсудили результат','Запас высокий','Договорились обсудить пробную партию',true,f.request);
  if r->'review'->>'closed_at' is null or (r->'task'->>'done')::boolean is distinct from (f.kind<>'work')
   or (r->'review'->>'visit_id' is not null) is distinct from (f.kind<>'task_only') then raise exception 'CLOSURE_RESULT: %',r;end if;
  r:=public.crm_visit_review_save_v2(case when f.kind='potential' then f.vid end,case when f.kind<>'potential' then f.tid end,
    'Обсудили результат','Запас высокий','Договорились обсудить пробную партию',true,f.request);
  if (r->>'potential_closed')::boolean is distinct from (f.kind<>'work') then raise exception 'RETRY_RESULT_LOST'; end if;
  from_task:=public.crm_visit_review_get_v2(null,f.tid);
  if f.kind<>'task_only' then
   from_visit:=public.crm_visit_review_get_v2(f.vid,null);
   if from_visit->'review'->>'id' is distinct from from_task->'review'->>'id' then raise exception 'REVIEW_NOT_SHARED'; end if;
  end if;
  if not jsonb_array_length(public.crm_visit_review_context_v2(f.next_route,f.cid)->'reviews')=1
   or not jsonb_array_length(public.crm_visit_review_context_v2(f.other_route,f.cid)->'reviews')=0 then raise exception 'ROUTE_CONTEXT_LEAKS';end if;
 end loop;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.visits v join visit_review_fixture f on v.id=f.vid where v.text<>'Исходная запись менеджера') then raise exception 'VISIT_EVIDENCE_EDITED'; end if;
 if (select count(*) from public.crm_task_events_v4 e join visit_review_fixture f on e.task_id=f.tid where e.kind='potential_stage_completed')<>2 then raise exception 'TASK_AUDIT_MISSING';end if;
 if (select count(*) from crm_private.visit_reviews_v2 f join visit_review_fixture t on t.cid=f.client_id)<>3 then raise exception 'DUPLICATED_REVIEW';end if;
end $$;
insert into public.visits(id,client_id,manager_name,date,result,text,route_plan_id)
select vid,cid,'Руднев',d-2,'Переговоры','Позже внесённый реальный визит',rid::text from visit_review_fixture where kind='task_only';
set local role authenticated;
do $$
declare f visit_review_fixture; rows jsonb;
begin
 select * into f from visit_review_fixture where kind='task_only';
 rows:=public.crm_visit_review_list_v2(f.d-8);
 if not exists(select from jsonb_array_elements(rows) x where x->>'task_id'=f.tid::text and x->>'visit_id'=f.vid::text)
 then raise exception 'LATER_VISIT_NOT_LINKED'; end if;
end $$;
reset role;
select 'PASS: director only, draft, shared task/visit review, no sale closure, next point history, and original visit evidence' result;
rollback;
