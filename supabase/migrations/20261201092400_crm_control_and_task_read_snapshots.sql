-- The Control Center needs one monthly figure, with the same calculation as the SKU report.
create function public.crm_control_triovist_month_v1(p_month date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users := crm_private.client_actor_v1();
  previous_month date := (p_month - interval '1 year')::date;
  result jsonb;
begin
  if actor.role <> 'boss' or not public.triovist_is_boss()
    or actor.id not in ('544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid, 'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;
  if p_month is null or p_month <> date_trunc('month', p_month)::date then
    raise exception 'invalid_month' using errcode = '22023';
  end if;

  with sales as materialized (
    select c.month, c.assigned_group, c.category, c.subgroup, c.product, c.sku,
      c.qty, c.revenue, coalesce(a.manager_email, '') manager_email,
      coalesce(a.manager_name, 'Не распределено') manager_name
    from public.triovist_sales_resolved_cache c
    left join public.triovist_group_assignments a on a.active
      and public.triovist_norm(a.group_name) = c.assigned_group_norm
    where c.month in (p_month, previous_month)
  ), items as (
    select round(coalesce(sum(revenue) filter (where month = p_month), 0), 2) revenue
    from sales
    group by assigned_group, category, subgroup, product, sku, manager_email, manager_name
    having coalesce(sum(qty), 0) <> 0 or coalesce(sum(revenue), 0) <> 0
  )
  select jsonb_build_object(
    'version', 'control.triovist.month.1',
    'month', to_char(p_month, 'YYYY-MM'),
    'actual', case when exists(select 1 from sales where month = p_month)
      then coalesce((select sum(revenue) from items), 0) end,
    'plan', (select nullif(round(sum(plan_amount), 2), 0)
      from public.triovist_plans where period_month = p_month)
  ) into result;
  return result;
end
$$;
revoke all on function public.crm_control_triovist_month_v1(date) from public, anon;
grant execute on function public.crm_control_triovist_month_v1(date) to authenticated;

-- A week or the full history and its evidence share the same database snapshot.
-- The summary returns only fields needed by the existing overdue predicate.
create function public.crm_task_workspace_snapshot_v1(p_week date default null, p_summary boolean default false) returns jsonb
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
      and (not p_summary or t.due_date < day_cutoff or c.control_at < now())
  )
  select jsonb_build_object(
    'version', 'tasks.workspace.snapshot.1',
    'managers', to_jsonb(managers),
    'tasks', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'id', t.id, 'client_id', t.client_id, 'manager_name', t.manager_name, 'manager_id', t.manager_id,
      'due_date', t.due_date, 'done', t.done, 'review_status', t.review_status, 'closed_by', t.closed_by,
      'fact_result', case when t.done then t.fact_result end, 'done_comment', case when t.done then t.done_comment end,
      'source', t.source, 'auto_generated', t.auto_generated, 'text', t.text, 'visit_id', t.visit_id,
      'ai_selection_context', jsonb_build_object('master_list', t.ai_selection_context->'master_list')
    ) else to_jsonb(t) end) from tasks t), '[]'::jsonb),
    'assignments', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', a.task_id, 'kind', a.kind, 'cancelled', a.cancelled, 'completed_at', a.completed_at
    ) else to_jsonb(a) end) from assignments a join tasks t on t.id = a.task_id), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', c.task_id, 'state', c.state, 'check_issue', c.check_issue,
      'control_at', c.control_at, 'progress_pct', c.progress_pct
    ) else to_jsonb(c) end) from contracts c join tasks t on t.id = c.task_id), '[]'::jsonb)
  ) into result;
  return result;
end
$$;
revoke all on function public.crm_task_workspace_snapshot_v1(date, boolean) from public, anon;
grant execute on function public.crm_task_workspace_snapshot_v1(date, boolean) to authenticated;
