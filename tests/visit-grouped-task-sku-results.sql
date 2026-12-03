-- Exercise the real visit transaction and roll back all fixture records.
begin;
create temp table visit_sku_fixture as
select
  gen_random_uuid() as grouped_client, gen_random_uuid() as exact_client,
  gen_random_uuid() as grouped_route, gen_random_uuid() as exact_route,
  gen_random_uuid() as grouped_task, gen_random_uuid() as exact_task, gen_random_uuid() as stale_task,
  (select id from public.users where name='Руднев' and role='manager' and region='Витебск' limit 1) as manager_id,
  (select id from public.users where role='boss' and region in ('Витебск','Все филиалы') order by id limit 1) as boss_id,
  (now() at time zone 'Europe/Minsk')::date as day;

insert into public.clients(id,name,region,manager_name,client_status)
select c.id,'Тест SKU визита — откат '||c.id::text,'Витебск','Руднев','Рабочий'
from visit_sku_fixture f cross join lateral (values(f.grouped_client),(f.exact_client)) c(id);

insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,region,address,approved,review_status)
select c.route,c.client,'Тест SKU визита — откат','Руднев',f.day,'Витебск','Тестовая 137',true,'approved'
from visit_sku_fixture f cross join lateral (values(f.grouped_route,f.grouped_client),(f.exact_route,f.exact_client)) c(route,client);

insert into public.tasks(id,client_id,manager_id,manager_name,text,due_date,done,review_status,source,ai_stock_items)
select c.task,c.client,f.manager_id,'Руднев','Тест SKU визита — откат',f.day,c.task=f.stale_task,'approved','must_list',c.items
from visit_sku_fixture f cross join lateral (values
  (f.grouped_task,f.grouped_client,'[{"sku":"73/5/1/14","product":"Первая лестница","qty":1},{"sku":"73/5/1/15","product":"Вторая лестница","qty":2}]'::jsonb),
  (f.exact_task,f.exact_client,'[{"sku":"75/6/1","product":"Точный SKU","qty":1}]'::jsonb),
  (f.stale_task,f.grouped_client,'[{"sku":"75/6/1","product":"Задача прошлой недели","qty":1}]'::jsonb)
) c(task,client,items);

insert into public.crm_task_contracts_v4(task_id,client_id,manager_name,branch,legal_key,route_id,route_day,week_start,control_at,approved_by,targets,baseline_ready)
select c.task,c.client,'Руднев','Витебск','fixture:'||c.client::text,c.route,f.day,date_trunc('week',f.day)::date,now()+interval '1 hour',f.boss_id,c.targets,true
from visit_sku_fixture f cross join lateral (values
  (f.grouped_task,f.grouped_client,f.grouped_route,'[{"sku":"73/5/1/14","product":"Товарная группа","qty":3,"group_key":"group:fixture","planned_skus":["73/5/1/14","73/5/1/15"],"match_skus":["73/5/1/14","73/5/1/15","73/5/1/16"]}]'::jsonb),
  (f.exact_task,f.exact_client,f.exact_route,'[{"sku":"75/6/1","product":"Точный SKU","qty":1}]'::jsonb)
) c(task,client,route,targets);

insert into public.crm_task_contracts_v4(task_id,client_id,manager_name,branch,legal_key,route_day,week_start,control_at,approved_by,targets,baseline_ready,state)
select f.stale_task,f.grouped_client,'Руднев','Витебск','fixture:'||f.grouped_client::text,f.day-7,
  date_trunc('week',f.day)::date-7,now()-interval '1 week',f.boss_id,
  '[{"sku":"75/6/1","product":"Задача прошлой недели","qty":1}]'::jsonb,true,'not_achieved'
from visit_sku_fixture f;

grant select on visit_sku_fixture to authenticated;
select set_config('request.jwt.claims',json_build_object(
  'sub',manager_id,'email',(select email from public.users where id=manager_id),'role','authenticated'
)::text,true) from visit_sku_fixture;
set local role authenticated;
do $$
declare
  f visit_sku_fixture;
  visit jsonb;
  saved jsonb;
  recorded jsonb;
  invalid jsonb;
  first_result jsonb:='{"sku":"73/5/1/14","result":"refused","reason":"Нет спроса"}';
  second_result jsonb:='{"sku":"73/5/1/15","result":"refused","reason":"Нет спроса"}';
  as_approved jsonb;
  stale jsonb;
begin
  select * into f from visit_sku_fixture;
  visit:=jsonb_build_object('client_id',f.grouped_client,'date',f.day,'text','Тест итогов','result','🤝 Переговоры');
  as_approved:=jsonb_build_array(jsonb_build_object('task_id',f.grouped_task,'sku_outcomes',jsonb_build_array(first_result,second_result)));
  stale:=jsonb_build_array(jsonb_build_object('task_id',f.stale_task,'sku_outcomes',
    '[{"sku":"75/6/1","result":"refused","reason":"Устаревший черновик"}]'::jsonb));

  begin
    perform public.crm_v2264_save_visit(visit,f.grouped_route::text,
      jsonb_build_array(jsonb_build_object('task_id',f.grouped_task,'sku_outcomes',jsonb_build_array(first_result))));
    raise exception 'MISSING_SKU_ACCEPTED';
  exception when raise_exception then
    if sqlerrm<>'Укажите итог по каждому утверждённому артикулу.' then raise; end if;
  end;

  for invalid in select value from jsonb_array_elements(jsonb_build_array(
    first_result, jsonb_set(second_result,'{sku}','"73/5/1/16"'))) loop
    begin
      perform public.crm_v2264_save_visit(visit,f.grouped_route::text,
        jsonb_build_array(jsonb_build_object('task_id',f.grouped_task,'sku_outcomes',jsonb_build_array(first_result,invalid))));
      raise exception 'UNAPPROVED_OR_DUPLICATED_SKU_ACCEPTED';
    exception when raise_exception then
      if sqlerrm<>'Список утверждённых артикулов изменился. Обновите CRM.' then raise; end if;
    end;
  end loop;

  saved:=public.crm_v2264_save_visit(visit,f.grouped_route::text,stale||as_approved);
  if saved->'visit'->>'id' is null then raise exception 'GROUPED_VISIT_NOT_SAVED'; end if;
  if saved->'skipped_sku_tasks' is distinct from jsonb_build_array(f.stale_task::text)
     or exists(select from public.crm_task_events_v4 where task_id=f.stale_task and kind='visit_sku_results')
  then raise exception 'STALE_TASK_OUTCOME_MUST_BE_SKIPPED'; end if;
  if public.crm_v2264_save_visit(visit,f.grouped_route::text,stale||as_approved)->'visit'->>'id' is distinct from saved->'visit'->>'id'
  then raise exception 'RETRY_DUPLICATED_VISIT'; end if;
  select payload->'items' into recorded from public.crm_task_events_v4
    where task_id=f.grouped_task and kind='visit_sku_results' and payload->>'visit_id'=saved->'visit'->>'id';
  if jsonb_array_length(recorded) is distinct from 2 or recorded->0->>'product' is distinct from 'Первая лестница'
     or recorded->1->>'product' is distinct from 'Вторая лестница' or recorded->0->>'plan' is distinct from '1'
     or recorded->1->>'plan' is distinct from '2' or recorded->1->>'reason' is distinct from 'Нет спроса'
  then raise exception 'APPROVED_ITEM_METADATA_OR_OUTCOME_LOST'; end if;

  saved:=public.crm_v2264_save_visit(jsonb_set(visit,'{client_id}',to_jsonb(f.exact_client)),f.exact_route::text,
    jsonb_build_array(jsonb_build_object('task_id',f.exact_task,'sku_outcomes',
      '[{"sku":"75/6/1","result":"sent_to_1c"}]'::jsonb)));
  if saved->'visit'->>'id' is null then raise exception 'EXACT_SKU_VISIT_NOT_SAVED'; end if;
end $$;
reset role;
do $$
declare f visit_sku_fixture;
begin
  select * into f from visit_sku_fixture;
  if (select count(*) from public.route_plans where id in (f.grouped_route,f.exact_route) and visited and linked_visit_id is not null)<>2
  then raise exception 'ROUTE_VISIT_LINK_MISSING'; end if;
  if exists(select from public.tasks where id in (f.grouped_task,f.exact_task) and done)
  then raise exception 'VISIT_OUTCOME_MUST_NOT_CLOSE_SHIPMENT_TASK'; end if;
  if has_function_privilege('authenticated','public.crm_visit_record_sku_results_v1(public.visits,uuid,jsonb,uuid)','execute')
     or has_function_privilege('anon','public.crm_visit_record_sku_results_v1(public.visits,uuid,jsonb,uuid)','execute')
  then raise exception 'PRIVATE_VALIDATOR_EXPOSED'; end if;
end $$;
select 'PASS: grouped and exact SKU visits, stale task recovery, validation, atomic route link and retry' as result;
rollback;
