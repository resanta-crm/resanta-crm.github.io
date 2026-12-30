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
          -- Include today's timed obligations before they expire. The workspace
          -- evaluates the precise instant for both navigation and the counter.
          when c.task_id is not null then c.control_at < ((day_cutoff + 1)::timestamp at time zone 'Europe/Minsk')
          when a.week_start is not null then a.week_start + 4 < day_cutoff
          when t.source = 'context_assignment' then t.due_date is not null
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
      'ai_selection_context', jsonb_strip_nulls(jsonb_build_object(
        'master_list', t.ai_selection_context->'master_list',
        'due_at', case when t.source='context_assignment' then t.ai_selection_context->'due_at' end
      ))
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

-- Facts for the director's visible page. Existing table policies still apply.
create function public.crm_task_director_facts_v1(p_tasks uuid[])
returns table (
  task_id uuid, visit_day date, route_removed boolean, absent_route boolean,
  next_week date, all_refused boolean, sent_to_1c boolean
)
language plpgsql stable security invoker set search_path = '' as $$
begin
  if not exists (
    select from public.users u where u.id=(select auth.uid()) and u.role='boss'
      and u.region in ('Витебск','Все филиалы')
      and coalesce(u.access_scope,'standard') not in ('triovist','payment_executor','service_manager')
  ) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if cardinality(p_tasks)>50 then
    raise exception 'maximum_50_tasks' using errcode='22023';
  end if;

  return query
  with scoped as materialized (
    select t.id,t.visit_id,t.client_id,t.manager_name,
      coalesce(a.route_id,c.route_id) as route_id,coalesce(a.route_day,c.route_day) as route_day,
      c.legal_key,c.week_start
    from public.tasks t
    left join public.crm_task_assignments_v5 a on a.task_id=t.id
    left join public.crm_task_contracts_v4 c on c.task_id=t.id
    where t.id=any(p_tasks) and (a.task_id is not null or c.task_id is not null)
      and exists (select from public.users u where u.name=t.manager_name and u.role='manager' and u.region='Витебск')
  )
  select t.id, linked.visit_day, r.removed,
    exists(select from public.manager_absences ab where ab.manager_name=t.manager_name
      and ab.status not in ('cancelled','deleted') and t.route_day between ab.date_from and ab.date_to),
    (select min(k.week_start) from public.crm_task_contracts_v4 k
      where k.legal_key=t.legal_key and k.week_start>t.week_start and k.state<>'cancelled'),
    sku.all_refused,sku.sent_to_1c
  from scoped t
  left join public.route_plans r on r.id=t.route_id and r.manager_name=t.manager_name
  left join lateral (
    select max(v.date) as visit_day
    from public.visits v
    where v.client_id=t.client_id and not coalesce(v.is_duplicate,false)
      and (v.id=t.visit_id or v.route_plan_id=t.route_id::text
        or (nullif(v.route_plan_id,'') is null and v.id::text=r.linked_visit_id))
      and coalesce(nullif(v.manager_name,''),(select u.name from public.users u where u.id=v.manager_id))=t.manager_name
  ) linked on true
  left join lateral (
    select bool_and(coalesce(i->>'result','')='refused') as all_refused,
      bool_or(i->>'result'='sent_to_1c') as sent_to_1c
    from (
      select e.payload->'items' as items from public.crm_task_events_v4 e
      where e.task_id=t.id and e.kind='visit_sku_results'
      order by e.payload->>'visit_date' desc nulls last,e.created_at desc,e.id desc limit 1
    ) latest
    cross join lateral jsonb_array_elements(case when jsonb_typeof(latest.items)='array'
      then latest.items else '[]'::jsonb end) i
  ) sku on true;
end
$$;
revoke all on function public.crm_task_director_facts_v1(uuid[]) from public, anon;
grant execute on function public.crm_task_director_facts_v1(uuid[]) to authenticated;
