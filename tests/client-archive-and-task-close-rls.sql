-- Production-schema fixture with fake records and no lasting writes.
begin;
create temp table archive_close_fixture as
select gen_random_uuid() client_id,gen_random_uuid() sibling_id,gen_random_uuid() task_id,
 gen_random_uuid() early_id,gen_random_uuid() visited_id,gen_random_uuid() next_id,
 gen_random_uuid() linked_id,gen_random_uuid() request_id,
 (select id from public.users where name='Руднев' and role='manager' limit 1) manager_id,
 (select id from public.users where name='Шкуран' and role='manager' limit 1) other_id,
 (select u.id from public.users u join public.crm_client_branch_users_v1 m on m.user_id=u.id
   where u.role='boss' and u.region='Витебск' limit 1) director_id,
 (select id from public.users where role='boss' and region='Гомель' limit 1) foreign_director_id,
 (timezone('Europe/Minsk',now())::date) today;
grant select on archive_close_fixture to authenticated;

insert into public.clients(id,name,region,manager_name,client_status,address)
 select client_id,'ТЕСТ АРХИВ A','Гомель','Руднев','Рабочий','Тестовый адрес 1' from archive_close_fixture
 union all select sibling_id,'ТЕСТ АРХИВ Б','Витебск','Руднев','Рабочий','Тестовый адрес 1' from archive_close_fixture;
insert into public.route_plans(id,client_id,client_name,manager_name,visit_date,address,approved,review_status,visited,linked_client_ids)
 select visited_id,client_id,'ТЕСТ АРХИВ A','Руднев',today-1,'Тестовый адрес 1',true,'approved',true,array[client_id] from archive_close_fixture
 union all select next_id,client_id,'ТЕСТ АРХИВ A','Руднев',today+1,'Тестовый адрес 1',true,'approved',false,array[client_id] from archive_close_fixture
 union all select linked_id,client_id,'ТЕСТ АРХИВ A','Руднев',today+2,'Тестовый адрес 1',true,'approved',false,array[client_id,sibling_id] from archive_close_fixture;
insert into public.tasks(id,client_id,manager_id,manager_name,text,done,review_status,source,due_date)
 select task_id,client_id,manager_id,'Руднев','Тест закрытия',false,'approved','must_list',today-1 from archive_close_fixture
 union all select early_id,client_id,manager_id,'Руднев','Тест будущей задачи',false,'approved','must_list',today+1 from archive_close_fixture;
insert into public.crm_task_contracts_v4(task_id,client_id,manager_name,branch,legal_key,route_id,route_day,week_start,control_at,approved_by,targets,baseline_ready,cutoff_state)
 select task_id,client_id,'Руднев','Витебск','test:'||task_id,visited_id,today-1,today-7,now()-interval '1 hour',director_id,
  '[{"sku":"75/6/1","product":"Товар","qty":2}]'::jsonb,true,'partial' from archive_close_fixture
 union all select early_id,client_id,'Руднев','Витебск','test:'||early_id,next_id,today+1,today,now()+interval '1 hour',director_id,
  '[{"sku":"75/6/1","product":"Товар","qty":2}]'::jsonb,true,null from archive_close_fixture;
insert into public.crm_task_assignments_v5(task_id,route_id,client_id,manager_name,week_start,route_day,kind,stage)
 select task_id,visited_id,client_id,'Руднев',today-7,today-1,'work','shipment' from archive_close_fixture
 union all select early_id,next_id,client_id,'Руднев',today,today+1,'work','shipment' from archive_close_fixture;

select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'email',u.email,'role','authenticated')::text
 from archive_close_fixture f join public.users u on u.id=f.manager_id),true);
set local role authenticated;
do $$
declare f record:=(select a from archive_close_fixture a); path text;
begin
 path:=f.client_id||'/'||f.manager_id||'/'||f.request_id||'.jpg';
 begin
  perform public.crm_task_director_close_v1(f.task_id,'Менеджер не закрывает задачу');
  raise exception 'manager closed shipment';
 exception when insufficient_privilege then null;end;
 begin
  update public.clients set is_archived=true where id=f.client_id;
  raise exception 'direct archive accepted';
 exception when insufficient_privilege then null;end;
 begin
  perform public.crm_client_archive_submit_v1(f.client_id,f.request_id,path,'Закрыта торговая точка');
  raise exception 'missing photo accepted';
 exception when raise_exception then if sqlerrm<>'CLIENT_ARCHIVE_PHOTO_REQUIRED' then raise;end if;end;
 insert into storage.objects(bucket_id,name,owner_id,metadata)
 values('client-archive-photos',path,f.manager_id::text,'{"mimetype":"image/jpeg","size":1000}');
 perform public.crm_client_archive_submit_v1(f.client_id,f.request_id,path,'Закрыта торговая точка');
 if (select is_archived from public.clients where id=f.client_id) is true then raise exception 'archive before approval';end if;
 if not exists(select 1 from storage.objects where name=path) then raise exception 'owner cannot read submitted photo';end if;
 begin
  perform public.crm_client_archive_review_v1(f.request_id,'approved');
  raise exception 'manager approved archive';
 exception when insufficient_privilege then null;end;
 insert into public.negotiations(client_id,client_name,manager_name,notes) values(f.client_id,'Неверное имя','Другой менеджер','Клиент ждёт сверки остатков');
 perform public.crm_task_report_v4(f.task_id,'Договорились перезвонить','Инвентаризация','Сверить полку',f.today+1);
end $$;
reset role;

select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'email',u.email,'role','authenticated')::text
 from archive_close_fixture f join public.users u on u.id=f.other_id),true);
set local role authenticated;
do $$
declare f record:=(select a from archive_close_fixture a);
begin
 if exists(select from public.crm_client_archive_requests_v1 where id=f.request_id) then raise exception 'foreign request visible';end if;
 if exists(select from storage.objects where bucket_id='client-archive-photos' and split_part(name,'/',1)=f.client_id::text) then raise exception 'foreign photo visible';end if;
 begin
  perform public.crm_task_planning_feedback_v1(f.next_id,f.client_id);
  raise exception 'foreign feedback visible';
 exception when insufficient_privilege then null;end;
end $$;
reset role;

-- The address is in Gomel, but the client belongs to the Vitebsk manager's branch.
select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'email',u.email,'role','authenticated')::text
 from archive_close_fixture f join public.users u on u.id=f.foreign_director_id),true);
set local role authenticated;
do $$
declare f record:=(select a from archive_close_fixture a);
begin
 if exists(select from public.crm_client_archive_list_v1('pending') l where l.client_id=f.client_id) then
  raise exception 'physical address granted unrelated branch access';
 end if;
 begin
  perform public.crm_client_archive_review_v1(f.request_id,'approved');
  raise exception 'unrelated regional director approved archive';
 exception when insufficient_privilege then null;end;
end $$;
reset role;

select set_config('request.jwt.claims',(select json_build_object('sub',u.id,'email',u.email,'role','authenticated')::text
 from archive_close_fixture f join public.users u on u.id=f.director_id),true);
set local role authenticated;
do $$
declare f record:=(select a from archive_close_fixture a); feedback jsonb;
begin
 if not exists(select from public.crm_client_archive_list_v1('pending') l where l.client_id=f.client_id)
   then raise exception 'director queue missing request'; end if;
 if not exists(select from storage.objects where bucket_id='client-archive-photos' and split_part(name,'/',1)=f.client_id::text)
   then raise exception 'director cannot inspect photo';end if;
 begin
  perform public.crm_task_director_close_v1(f.early_id,'Срок проверки ещё впереди');
  raise exception 'future task manual close';
 exception when raise_exception then if sqlerrm<>'TASK_DIRECTOR_CLOSE_NOT_OVERDUE' then raise;end if;end;
 perform public.crm_task_director_close_v1(f.task_id,'Следующий визит после инвентаризации');
 perform public.crm_task_director_close_v1(f.task_id,'Дублирующее нажатие');
 if not exists(select from public.tasks where id=f.task_id and done and result_achieved is null
   and closed_by='Руководитель · без 1С' and done_comment='Следующий визит после инвентаризации')
 or not exists(select from public.crm_task_contracts_v4 where task_id=f.task_id and state='in_progress' and cutoff_state='partial')
 or (select count(*) from public.crm_task_events_v4 where task_id=f.task_id and kind='director_closed')<>1 then
  raise exception 'manual closure overwrote 1C or audit fields';
 end if;
 if exists(select from jsonb_array_elements(public.crm_task_workspace_snapshot_v1(null,true)->'tasks') x where x->>'id'=f.task_id::text) then
  raise exception 'manually closed task remains in overdue snapshot';end if;
 feedback:=public.crm_task_planning_feedback_v1(f.next_id,f.client_id);
 if not feedback->'negotiations' @> '[{"author":"Руднев","notes":"Клиент ждёт сверки остатков"}]'
  or not feedback->'outcomes' @> '[{"kind":"director_closed","details":{"comment":"Следующий визит после инвентаризации"}},{"kind":"manager_report","details":{"next":"Сверить полку"}}]' then
  raise exception 'future planning lost negotiation or decision: %',feedback;
 end if;
 perform public.crm_client_archive_review_v1(f.request_id,'approved');
 perform public.crm_client_archive_review_v1(f.request_id,'approved');
 if not exists(select from public.crm_client_archive_list_v1('archived') l where l.client_id=f.client_id)
    or exists(select from public.crm_client_archive_list_v1('pending') l where l.client_id=f.client_id) then raise exception 'client not moved to archive';end if;
 if not exists(select from public.tasks where id=f.early_id and not done and review_status='stale_review' and closed_by='Архив клиента')
    or not exists(select from public.crm_task_contracts_v4 where task_id=f.early_id and state='cancelled')
    or not exists(select from public.crm_task_assignments_v5 where task_id=f.early_id and cancelled) then
   raise exception 'archived client still has open task';
 end if;
 if not exists(select from public.route_plans where id=f.visited_id and visited and not removed)
    or not exists(select from public.route_plans where id=f.next_id and removed)
    or not exists(select from public.route_plans where id=f.linked_id and client_id=f.sibling_id and f.client_id<>all(linked_client_ids) and not removed)
    or not exists(select from public.tasks where id=f.task_id and done and done_comment='Следующий визит после инвентаризации') then
   raise exception 'archive failed to preserve historical or sibling records';
 end if;
 begin
  insert into public.route_plans(client_id,client_name,manager_name,visit_date) values(f.client_id,'ТЕСТ АРХИВ A','Руднев',f.today+4);
  raise exception 'archived route inserted';
 exception when insufficient_privilege then if sqlerrm<>'CLIENT_ARCHIVED' then raise; end if;end;
 begin
  insert into public.tasks(client_id,manager_name,text,due_date) values(f.client_id,'Руднев','Новая задача',f.today+4);
  raise exception 'archived task inserted';
 exception when insufficient_privilege then if sqlerrm<>'CLIENT_ARCHIVED' then raise;end if;end;
end $$;
reset role;
select 'PASS: director closure, independent 1C, manager notes, review and photo access, archive workflow, route/task guards and retained history' result;
rollback;
