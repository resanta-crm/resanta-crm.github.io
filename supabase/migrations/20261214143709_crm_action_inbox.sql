create schema crm_action_private;
revoke all on schema crm_action_private from public, anon, authenticated;
grant usage on schema crm_action_private to authenticated;

-- This is also the source of the "Требуют моего действия" payment filter.
create function crm_action_private.payments_v1() returns setof public.payment_registry
language sql stable security definer set search_path='' as $$
  with rights as materialized (
    select public.payment_registry_can_view() as can_view,
      public.payment_registry_can_approve() as can_approve,
      public.payment_registry_can_pay() as can_pay,
      public.payment_registry_can_create() as can_create,
      public.payment_actor_email() as email
    where auth.uid() is not null and auth.jwt()->>'is_anonymous' is distinct from 'true'
      and public.crm_access_legacy_read_v1()
  )
  select p.* from public.payment_registry p cross join rights r
  where r.can_view and ((r.can_approve and p.status='submitted') or (r.can_pay and p.status='approved')
    or (r.can_create and p.status='draft' and lower(p.created_by_email)=r.email));
$$;
revoke all on function crm_action_private.payments_v1() from public, anon, authenticated;

create function crm_action_private.payment_list_v1(p_offset integer)
returns jsonb language sql stable security definer set search_path='' as $$
  with pending as materialized (select * from crm_action_private.payments_v1()),
  page as (
    select p.*,
      (p.month<date_trunc('month',timezone('Europe/Minsk',now()))::date) as is_carryover,
      coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'storage_path', f.storage_path,
        'original_name', f.original_name) order by f.created_at)
        from public.payment_registry_files f where f.payment_id=p.id),'[]'::jsonb) as files
    from pending p order by p.due_date nulls last,p.created_at,p.id
    limit 30 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object('total',(select count(*) from pending),
    'rows',coalesce((select jsonb_agg(to_jsonb(page) order by due_date nulls last,created_at,id) from page),'[]'::jsonb));
$$;
revoke all on function crm_action_private.payment_list_v1(integer) from public,anon,authenticated;
grant execute on function crm_action_private.payment_list_v1(integer) to authenticated;

create function public.crm_payment_action_list_v1(p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  select crm_action_private.payment_list_v1(p_offset);
$$;
revoke all on function public.crm_payment_action_list_v1(integer) from public,anon,authenticated;
grant execute on function public.crm_payment_action_list_v1(integer) to authenticated;

create function crm_action_private.inbox_v1(p_section text)
returns table(section text, item_id text, title text, action text, period date, detail text)
language sql stable security definer set search_path='' as $$
  with actor as materialized (
    select u.id,u.name,lower(u.email) as email,u.role,u.region,coalesce(u.access_scope,'standard') as scope,
      timezone('Europe/Minsk',now())::date as today
    from public.users u where u.id=auth.uid() and auth.jwt()->>'is_anonymous' is distinct from 'true'
      and public.crm_access_legacy_read_v1() and u.role<>'auditor'
  ), route_requests as (
    select r.manager_name,date_trunc('month',r.visit_date)::date as month
    from public.route_plans r cross join actor a
    where (p_section is null or p_section='routes-boss') and a.role='boss' and a.scope='standard'
      and r.source='manager' and r.review_status='pending' and not coalesce(r.removed,false)
      and r.visit_date>=date_trunc('month',a.today)
    union
    select m.manager_name,(m.route_month||'-01')::date
    from public.route_month_workflow m cross join actor a
    where a.role='boss' and a.scope='standard' and (p_section is null or p_section='routes-boss')
      and m.status='joint_review' and m.route_month>=to_char(a.today,'YYYY-MM')
      and exists (select 1 from public.route_plans r where r.manager_name=m.manager_name
        and to_char(r.visit_date,'YYYY-MM')=m.route_month
        and not coalesce(r.removed,false) and not coalesce(r.visited,false)
        and not coalesce(r.approved,false) and coalesce(r.review_status,'pending')<>'approved')
  )
  select 'payment-registry',p.id::text,p.description,
    case p.status when 'draft' then 'Отправить на согласование' when 'submitted' then 'Согласовать'
      else 'Отметить оплату' end,p.due_date,null::text
  from crm_action_private.payments_v1() p where p_section is null or p_section='payment-registry'
  union all
  select 'routes-boss',r.manager_name||':'||r.month,r.manager_name,'Проверить маршрут',r.month,r.manager_name
  from route_requests r cross join actor a
  where exists(select 1 from public.users u where u.name=r.manager_name and u.role='manager'
    and coalesce(u.access_scope,'standard')='standard' and (u.region=a.region or a.region='Все филиалы'))
  union all
  select 'my-routes',r.manager_name||':'||r.route_month,'Проект маршрута','Проверить и отправить',
    (r.route_month||'-01')::date,r.manager_name
  from public.route_month_workflow r cross join actor a
  where (p_section is null or p_section='my-routes') and a.role='manager' and a.scope='standard'
    and r.manager_name=a.name and r.status='boss_draft' and r.route_month>=to_char(a.today,'YYYY-MM')
    and exists(select 1 from public.route_plans d where d.manager_name=r.manager_name
      and to_char(d.visit_date,'YYYY-MM')=r.route_month
      and not coalesce(d.removed,false) and not coalesce(d.visited,false) and not coalesce(d.approved,false)
      and coalesce(d.review_status,'pending')<>'approved')
  union all
  select 'promotions',p.id::text,p.title,
    case p.status when 'draft_manager' then 'Отправить на согласование'
      when 'rejected' then 'Доработать заявку' when 'approved' then 'Взять в работу'
      else 'Согласовать' end,p.start_date,p.client_name
  from public.promotions p cross join actor a
  where (p_section is null or p_section='promotions') and a.scope='standard' and (
    (a.role='boss' and a.email='sidarovich_kn@resanta.ru' and p.status='pending_df'
      and p.manager_submitted_by is not null and p.manager_submitted_at is not null)
    or (a.role='boss' and a.email='payushin_ar@resanta.ru' and p.status='pending_dfs')
    or (a.role='manager' and p.manager_name=a.name and p.status in ('draft_manager','rejected','approved') and p.end_date>=a.today)
  )
  union all
  select 'triovist',t.id::text,t.title,
    case t.status when 'pending_approval' then 'Согласовать' when 'awaiting_check' then 'Проверить результат'
      when 'new' then 'Принять в работу' else 'Продолжить задачу' end,t.period_month,t.group_name
  from public.triovist_ai_tasks t cross join actor a
  where (p_section is null or p_section='triovist') and t.director_closed_at is null
    and lower(t.manager_email) in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
    and ((a.role='boss' and a.email='payushin_ar@resanta.ru' and t.status in ('pending_approval','awaiting_check'))
      or (a.role='manager' and a.scope='triovist' and lower(t.manager_email)=a.email
        and t.period_month=date_trunc('month',a.today) and t.status in ('new','accepted','in_progress','overdue','partial')))
  union all
  select 'negotiations',n.id::text,n.prospect_name,
    case when n.review is null or n.review->>'summary_only'='true' then 'Разобрать запись' else 'Ответить на вопрос разбора' end,
    timezone('Europe/Minsk',n.created_at)::date,n.manager_name
  from public.crm_negotiation_training_v1 n cross join actor a
  where (p_section is null or p_section='negotiations') and a.scope='standard' and a.region='Витебск'
    and a.role in ('manager','boss') and n.workspace='production' and n.audio_state='ready'
    and (a.id=n.owner_id or (a.role='boss' and exists(
      select 1 from public.users u where u.id=n.owner_id and u.region=a.region and u.access_scope='standard'
    )))
    and ((a.id=n.owner_id and exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(n.review->'cases')='array'
        then n.review->'cases' else '[]'::jsonb end) entry where entry->'score'='null'::jsonb
    )) or ((n.review is null or n.review->>'summary_only'='true') and exists (
      select distinct line->>'speaker' from jsonb_array_elements(case when jsonb_typeof(n.transcript)='array'
        then n.transcript else '[]'::jsonb end) line
      where nullif(line->>'speaker','') is not null offset 1
    )))
  union all
  select 'markdown',i.id::text,i.nomenclature,
    case when a.email='payushin_ar@resanta.ru' and i.review_status='ready_for_pricing'
      then 'Назначить цену' else 'Выполнить поручение по уценке' end,null::date,i.article
  from public.markdown_items i cross join actor a
  where (p_section is null or p_section='markdown') and i.is_active and i.status='active'
    and ((a.email='payushin_ar@resanta.ru' and i.review_status='ready_for_pricing') or exists (
      select 1 from public.markdown_assignments m where m.item_id=i.id and m.manager_id=a.id
        and m.task_id is null and m.status in ('assigned','in_work')
    ))
  union all
  select 'markdown',e.id::text,i.nomenclature,
    case when a.email='service_vitebsk@resanta.ru' then 'Дать пояснение по уценке'
      when e.event_type='sale_claim' then 'Проверить расхождение' else 'Проверить пояснение МСЦ' end,
    timezone('Europe/Minsk',e.reported_at)::date,
    case when a.email='service_vitebsk@resanta.ru' then 'service_needed'
      when e.event_type='sale_claim' then 'discrepancy' else 'service_waiting' end
  from public.markdown_sale_events e join public.markdown_items i on i.id=e.item_id cross join actor a
  where (p_section is null or p_section='markdown') and (
    (a.email='service_vitebsk@resanta.ru' and e.event_type in ('unreported_reduction','unreported_exit')
      and e.status='open' and coalesce(e.service_review_status,'')<>'submitted')
    or (a.email='payushin_ar@resanta.ru' and (
      (e.event_type='sale_claim' and e.status='discrepancy')
      or (e.event_type in ('unreported_reduction','unreported_exit') and e.status='open'
        and e.service_review_status='submitted')
    ))
  )
  union all
  select 'warehouse-control',s.id::text,'УПД · '||coalesce(s.document_no,'без номера'),
    case s.status when 'draft' then 'Начать приёмку' else 'Проверить ход приёмки' end,s.document_date,'receiving'
  from public.warehouse_receiving_sessions s cross join actor a
  where (p_section is null or p_section='warehouse-control') and public.warehouse_receiving_can_access_v1()
    and public.warehouse_receiving_can_manage_v1() and s.warehouse='Витебск' and s.status in ('draft','active')
  union all
  select 'warehouse-control',o.id::text,'Счёт · '||coalesce(o.document_no,'без номера'),
    case o.status when 'draft' then 'Назначить ТСД' when 'device_setup_pending' then 'Подключить ТСД'
      when 'shortage' then 'Проверить недостачу' else 'Проверить отгрузку' end,o.document_date,'orders'
  from public.warehouse_pick_orders_v1 o cross join actor a
  where (p_section is null or p_section='warehouse-control') and
    (public.warehouse_pick_role_v1()='supervisor' or (public.warehouse_pick_role_v1()='office' and lower(o.creator_email)=a.email))
    and o.status in ('draft','device_setup_pending','shortage','ready')
  union all
  select 'support',t.id::text,'Обращение №'||t.number,
    case t.status when 'needs_info' then 'Дополнить обращение'
      when 'resolved' then 'Проверить исправление' else 'Согласовать план' end,null::date,t.section
  from public.crm_support_tickets_v1 t cross join actor a
  join public.crm_support_acl_v1 acl on acl.user_id=a.id and acl.allowed
  where (p_section is null or p_section='support') and (
    (t.reporter_id=a.id and t.status in ('needs_info','resolved'))
    or (acl.approver and t.status='awaiting_approval')
  );
$$;
revoke all on function crm_action_private.inbox_v1(text) from public, anon, authenticated;
grant execute on function crm_action_private.inbox_v1(text) to authenticated;

create function public.crm_action_inbox_v1(p_section text default null,p_offset integer default 0)
returns jsonb language sql stable security invoker set search_path='' as $$
  with inbox as materialized (select * from crm_action_private.inbox_v1(p_section)),
  page as (
    select * from inbox where p_section is not null
    order by period nulls last,title,item_id limit 25 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
    'counts',coalesce((select jsonb_object_agg(section,n) from
      (select section,count(*) n from inbox group by section) counts),'{}'::jsonb),
    'rows',coalesce((select jsonb_agg(to_jsonb(page) order by period nulls last,title,item_id) from page),'[]'::jsonb)
  );
$$;
revoke all on function public.crm_action_inbox_v1(text,integer) from public,anon,authenticated;
grant execute on function public.crm_action_inbox_v1(text,integer) to authenticated;
