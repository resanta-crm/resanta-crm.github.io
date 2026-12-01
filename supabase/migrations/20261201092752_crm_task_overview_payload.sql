-- Pass only possible overdue candidates to the existing CRM predicate.
-- History is opened on demand through the paginated task tables.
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
        and (t.due_date < day_cutoff or c.control_at < now())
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
      'task_id', a.task_id, 'kind', a.kind, 'cancelled', a.cancelled, 'completed_at', a.completed_at
    ) else to_jsonb(a) end) from assignments a join tasks t on t.id = a.task_id), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', c.task_id, 'state', c.state, 'check_issue', c.check_issue,
      'control_at', c.control_at, 'progress_pct', c.progress_pct
    ) else to_jsonb(c) - 'baseline' end) from contracts c join tasks t on t.id = c.task_id), '[]'::jsonb)
  ) into result;
  return result;
end
$$;
