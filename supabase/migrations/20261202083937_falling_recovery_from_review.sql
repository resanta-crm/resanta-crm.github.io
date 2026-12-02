create function public.crm_falling_recovery_create_v1(p_client uuid, p_route uuid, p_text text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.users := crm_private.visit_desk_actor_v1();
 route public.route_plans;
 target public.clients;
 assigned public.users;
 note text := btrim(coalesce(p_text,''));
 entity uuid;
 task public.tasks;
begin
 if actor.role is distinct from 'boss' then
   raise exception 'Назначение доступно руководителю' using errcode='42501';
 end if;
 if length(note) not between 1 and 4000 then
   raise exception 'Опишите задачу для менеджера (до 4000 знаков)' using errcode='22023';
 end if;
 select * into route from public.route_plans where id=p_route
   and not coalesce(removed,false) and not coalesce(is_office_day,false)
   and (approved or review_status='approved')
   and visit_date>=timezone('Europe/Minsk',now())::date for share;
 if not found or not public.crm_tasks_access_v4(p_client,route.manager_name) then
   raise exception 'Выберите будущий утверждённый визит клиента' using errcode='42501';
 end if;

 select entity_id into entity from public.client360_entity_clients_v1 where client_id=p_client;
 select c.* into target from public.clients c
 where c.id=any(array_prepend(route.client_id,coalesce(route.linked_client_ids,'{}'::uuid[])))
   and (c.id=p_client or exists (
     select 1 from public.client360_entity_clients_v1 e where e.entity_id=entity and e.client_id=c.id))
   and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
   and public.crm_tasks_access_v4(c.id,route.manager_name)
 order by (c.id=p_client) desc,(c.id=route.client_id) desc,c.id limit 1;
 if target.id is null then
   raise exception 'Визит не связан с карточкой этого клиента' using errcode='42501';
 end if;
 select * into assigned from public.users
 where name=route.manager_name and role='manager' and region='Витебск';

 perform pg_advisory_xact_lock(hashtextextended('recovery:'||coalesce(entity,p_client)::text||':'||route.manager_name,0));
 select t.* into task from public.tasks t
 where (t.client_id in (p_client,target.id) or exists (
    select 1 from public.client360_entity_clients_v1 e where e.entity_id=entity and e.client_id=t.client_id))
   and t.manager_name=route.manager_name and t.done is not true
   and coalesce(t.review_status,'') not in ('rejected','cancelled')
   and (t.source in ('falling_ai','falling_manual') or t.text ~* 'восстановить продажи клиента'
     or position('[ПАДЕНИЕ ПРОДАЖ]' in upper(t.text))>0)
 order by t.created_at desc limit 1;
 if found then
   return jsonb_build_object('task',to_jsonb(task),'created',false);
 end if;

 insert into public.tasks(client_id,manager_id,manager_name,title,text,due_date,done,auto_generated,
   review_status,reviewed_by,reviewed_at,source,criteria,ai_selection_context)
 values (target.id,assigned.id,route.manager_name,'Восстановить продажи клиента',note,route.visit_date,false,false,
   'approved',actor.name,now(),'falling_manual','Зафиксировать итог разговора и договорённости в CRM.',
   jsonb_build_object('type','falling_recovery','route_plan_id',route.id,'route_date',route.visit_date))
 returning * into task;
 return jsonb_build_object('task',to_jsonb(task),'created',true);
end $$;

revoke all on function public.crm_falling_recovery_create_v1(uuid,uuid,text) from public,anon;
grant execute on function public.crm_falling_recovery_create_v1(uuid,uuid,text) to authenticated;
