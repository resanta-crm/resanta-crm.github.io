-- Keep historical records in their sections. Only current approvals and uncompleted warehouse actions enter navigation.
create or replace function crm_action_private.inbox_v1(p_section text)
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
  where (p_section is null or p_section='triovist') and t.director_closed_at is null and t.closed_at is null
    and t.period_month=date_trunc('month',a.today)::date
    and lower(t.manager_email) in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru')
    and ((a.role='boss' and a.email='payushin_ar@resanta.ru' and t.status in ('pending_approval','awaiting_check'))
      or (a.role='manager' and a.scope='triovist' and lower(t.manager_email)=a.email
        and t.status in ('new','accepted','in_progress','overdue','partial')))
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
    )) or ((n.review is null or n.review->>'summary_only'='true')
      and timezone('Europe/Minsk',n.created_at)::date >= date_trunc('month',a.today)::date and exists (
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
    and public.warehouse_receiving_can_manage_v1() and s.warehouse='Витебск' and (s.status='active' or (s.status='draft' and s.document_date>=date_trunc('month',a.today)::date))
  union all
  select 'warehouse-control',o.id::text,'Счёт · '||coalesce(o.document_no,'без номера'),
    case o.status when 'draft' then 'Назначить ТСД' when 'device_setup_pending' then 'Подключить ТСД'
      else 'Проверить недостачу' end,o.document_date,'orders'
  from public.warehouse_pick_orders_v1 o cross join actor a
  where (p_section is null or p_section='warehouse-control') and
    (public.warehouse_pick_role_v1()='supervisor' or (public.warehouse_pick_role_v1()='office' and lower(o.creator_email)=a.email))
    and o.shipped_at is null and o.realized_at is null
    and (o.status='shortage' or (o.status in ('draft','device_setup_pending')
      and o.document_date>=date_trunc('month',a.today)::date))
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

-- Send the same deadline and route fields used by the task list to both counters.
create or replace function public.crm_task_workspace_snapshot_v1(p_week date default null, p_summary boolean default false) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  actor public.users;
  managers text[];
  day_cutoff date := timezone('Europe/Minsk', now())::date;
  result jsonb;
begin
  select u.* into actor from public.users u where u.id = auth.uid();
  if actor.id is null or not (
    actor.role = 'boss' and actor.region in ('Витебск', 'Все филиалы')
    or actor.role = 'manager' and actor.region = 'Витебск'
  ) or coalesce(actor.access_scope, 'standard') in ('triovist', 'payment_executor', 'service_manager') then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct u.name order by u.name), '{}'::text[]) into managers
  from public.users u
  where u.role = 'manager' and u.region = 'Витебск'
    and (actor.role = 'boss' or u.id = actor.id);

  if (p_week is null and not p_summary) or (p_week is not null and p_summary) then
    raise exception 'invalid_workspace_period' using errcode = '22023';
  end if;

  with assignments as materialized (
    select a.* from public.crm_task_assignments_v5 a
    where p_week is null or a.week_start = p_week
  ), contracts as materialized (
    select c.* from public.crm_task_contracts_v4 c
    where p_week is null or c.week_start = p_week
  ), tasks as materialized (
    select t.* from public.tasks t
    left join assignments a on a.task_id = t.id
    left join contracts c on c.task_id = t.id
    where t.manager_name = any(managers)
      and (p_week is null or t.due_date between p_week and p_week + 6 or a.task_id is not null)
      and (not p_summary or (
        coalesce(t.review_status, '') not in ('pending', 'stale_review')
        and (not coalesce(t.done, false) or c.task_id is not null)
        and not exists (select 1 from public.clients cl where cl.id=t.client_id and cl.is_archived)
        and case
          when c.task_id is not null then c.control_at < now()
          when a.week_start is not null then a.week_start + 4 < day_cutoff
          else t.due_date < day_cutoff
        end
      ))
  )
  select jsonb_build_object(
    'version', 'tasks.workspace.snapshot.1',
    'managers', to_jsonb(managers),
    'tasks', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'id', t.id, 'client_id', t.client_id, 'manager_name', t.manager_name, 'manager_id', t.manager_id,
      'due_date', t.due_date, 'done', t.done, 'review_status', t.review_status, 'closed_by', t.closed_by,
      'fact_result', case when t.done and t.closed_by = 'CRM' then t.fact_result end,
      'done_comment', case when t.done and t.closed_by = 'CRM' then t.done_comment end,
      'source', t.source, 'auto_generated', t.auto_generated, 'visit_id', t.visit_id,
      'text', left(ltrim(t.text, U&'\0009\000a\000b\000c\000d\0020\00a0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200a\2028\2029\202f\205f\3000\feff'), 1),
      'ai_selection_context', jsonb_build_object('master_list', t.ai_selection_context->'master_list')
    ) else to_jsonb(t) end) from tasks t), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', a.task_id, 'kind', a.kind, 'cancelled', a.cancelled, 'completed_at', a.completed_at,
      'week_start', a.week_start, 'route_day', a.route_day
    ) else to_jsonb(a) end) from assignments a join tasks t on t.id = a.task_id), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', c.task_id, 'state', c.state, 'check_issue', c.check_issue,
      'control_at', c.control_at, 'progress_pct', c.progress_pct,
      'route_id', c.route_id, 'route_day', c.route_day
    ) else to_jsonb(c) - 'baseline' end) from contracts c join tasks t on t.id = c.task_id), '[]'::jsonb)
  ) into result;
  return result;
end
$$;
