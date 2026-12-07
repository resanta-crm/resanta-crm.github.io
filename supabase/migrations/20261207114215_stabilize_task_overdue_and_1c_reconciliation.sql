-- Route tasks belong to the approved week. Mutable due dates only determine
-- the period of tasks without a route assignment or shipment contract.
CREATE OR REPLACE FUNCTION public.crm_task_workspace_snapshot_v1(p_week date DEFAULT NULL::date, p_summary boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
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

  with tasks as materialized (
    select t.* from public.tasks t
    left join public.crm_task_assignments_v5 a on a.task_id = t.id
    left join public.crm_task_contracts_v4 c on c.task_id = t.id
    where t.manager_name = any(managers)
      and (p_week is null or case
        when a.task_id is not null then a.week_start = p_week
        when c.task_id is not null then c.week_start = p_week
        else t.due_date between p_week and p_week + 6
      end)
      and (not p_summary or (
        (actor.role = 'boss' or coalesce(a.route_day,
          case when c.route_id is not null then c.route_day end, '-infinity'::date) <= day_cutoff)
        and coalesce(t.review_status, '') not in ('pending', 'stale_review')
        and not coalesce(t.done, false)
        and not coalesce(a.cancelled, false)
        and a.completed_at is null
        and coalesce(c.state, '') not in ('verified', 'cancelled')
        and case when c.task_id is not null then c.control_at < now()
          else coalesce(a.week_start + 4,t.due_date) < day_cutoff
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
      'task_id', a.task_id, 'week_start', a.week_start, 'route_day', a.route_day, 'kind', a.kind, 'cancelled', a.cancelled, 'completed_at', a.completed_at
    ) else to_jsonb(a) end) from public.crm_task_assignments_v5 a join tasks t on t.id = a.task_id), '[]'::jsonb),
    'contracts', coalesce((select jsonb_agg(case when p_summary then jsonb_build_object(
      'task_id', c.task_id, 'route_id', c.route_id, 'route_day', c.route_day, 'state', c.state, 'check_issue', c.check_issue,
      'control_at', c.control_at, 'progress_pct', c.progress_pct
    ) else to_jsonb(c) - 'baseline' end) from public.crm_task_contracts_v4 c join tasks t on t.id = c.task_id), '[]'::jsonb)
  ) into result;
  return result;
end
$function$;

-- Keep the Friday result separate from later fulfillment. Missing evidence
-- must not reopen an already verified shipment.
CREATE OR REPLACE FUNCTION public.crm_tasks_reconcile_v4()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c record; item jsonb; rows jsonb; actual numeric; goal numeric; pct numeric; complete boolean;
 verified int:=0; checked int:=0; issue text; new_state text; d date; first_day date; last_day date; old_state text; cut_rows jsonb; cut_complete boolean; cut_issue boolean; cut_state text;
 baseline_run_id uuid; baseline_source_at timestamptz; recovered_baseline jsonb;
 missing_day date; today date:=(now() at time zone 'Europe/Minsk')::date;
begin
 perform pg_advisory_xact_lock(hashtext('crm_tasks_reconcile_v4'));
 for c in
  select contract.* from public.crm_task_contracts_v4 contract
  join public.tasks t on t.id=contract.task_id
  left join public.crm_task_assignments_v5 assignment on assignment.task_id=contract.task_id
  where contract.state<>'cancelled' and not coalesce(assignment.cancelled,false)
   and not (coalesce(t.done,false) and coalesce(t.closed_by,'')='CRM'
    and concat_ws(' ',t.fact_result,t.done_comment) ~* 'замен[её]н|системно закрыта')
  order by contract.approved_at,contract.task_id for update of contract
 loop
  old_state:=c.state; rows:='[]'; complete:=true; pct:=0; issue:=null;
  first_day:=greatest(c.week_start,(c.approved_at at time zone 'Europe/Minsk')::date);
  last_day:=least(today,coalesce((select min(greatest(n.week_start,(n.approved_at at time zone 'Europe/Minsk')::date))-1 from public.crm_task_contracts_v4 n where n.legal_key=c.legal_key and n.week_start>c.week_start and n.state<>'cancelled'),'infinity'::date));
  if not c.baseline_ready then
   -- The mail can arrive after approval. Only its original timestamp can establish the baseline.
   select s.id,s.source_message_at into baseline_run_id,baseline_source_at
   from public.crm_daily_sales_runs_v4 s
   where s.branch=c.branch and s.report_day=(c.approved_at at time zone 'Europe/Minsk')::date
     and s.source_message_at between c.approved_at-interval '2 hours' and c.approved_at
   order by s.source_message_at desc,s.received_at desc,s.id desc
   limit 1;

   if found then
    select jsonb_object_agg(i->>'sku',coalesce((
     select sum(r.qty) from public.crm_daily_sales_rows_v4 r
     where r.run_id=baseline_run_id and r.legal_key=c.legal_key and r.sku=any(crm_private.task_target_matches_v6(i))
    ),0))
    into recovered_baseline from jsonb_array_elements(c.targets) i;

    update public.crm_task_contracts_v4
    set baseline=recovered_baseline,baseline_ready=true where task_id=c.task_id;
    c.baseline:=recovered_baseline;
    c.baseline_ready:=true;
    insert into public.crm_task_events_v4(task_id,kind,payload)
    values(c.task_id,'baseline_recovered',jsonb_build_object(
     'run_id',baseline_run_id,'source_message_at',baseline_source_at,'baseline',recovered_baseline));
   else
    issue:='Не зафиксирован исходный дневной срез на момент утверждения';
   end if;
  end if;
  select min(days.d::date) into missing_day
  from generate_series(first_day,last_day,interval '1 day') days(d)
  where not exists(select 1 from public.crm_daily_sales_runs_v4 s
   where s.branch=c.branch and s.report_day=days.d::date);

  for item in select value from jsonb_array_elements(c.targets) loop
   goal:=(item->>'qty')::numeric; actual:=0;
   for d in select generate_series(first_day,last_day,interval '1 day')::date loop
    actual:=actual+case when item ? 'group_key' then crm_private.task_target_quantity_v6(c.legal_key,item,d) else public.crm_tasks_daily_qty_v4(c.legal_key,item->>'sku',d) end;
   end loop;
   actual:=greatest(0,actual-case when first_day=(c.approved_at at time zone 'Europe/Minsk')::date then coalesce((c.baseline->>(item->>'sku'))::numeric,0) else 0 end);
   pct:=pct+least(1,actual/goal);
   if actual<goal then complete:=false; end if;
   rows:=rows||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',item->>'product',
     'target',goal,'actual',actual,'remaining',greatest(0,goal-actual))||case when item ? 'group_key' then jsonb_build_object('group_key',item->>'group_key','planned_skus',item->'planned_skus') else '{}'::jsonb end);
  end loop;
  pct:=round(pct/jsonb_array_length(c.targets)*100,2);
  -- The next intraday report may not have arrived yet. An already complete
  -- plan can be confirmed against the earlier available days.
  if missing_day is not null and (missing_day<today or not complete) then
   issue:=coalesce(issue,'Не поступил дневной отчёт за '||missing_day::text);
  end if;
  -- A missing report is not evidence that a confirmed shipment was reversed.
  if old_state='verified' and issue is not null then continue; end if;
  new_state:=case when issue is null and complete then 'verified'
    when now()<c.control_at then 'in_progress'
    when issue is not null then 'check_error'
    when pct>0 then 'partial' else 'not_achieved' end;
  update public.crm_task_contracts_v4 set state=new_state,progress=rows,progress_pct=pct,checked_at=now(),check_issue=issue,
   verified_at=case when new_state='verified' then coalesce(verified_at,now()) else null end where task_id=c.task_id;
  if new_state='verified' then
   update public.tasks set done=true,result_achieved='yes',closed_by='Проверка 1С',done_at=coalesce(done_at,now()),
    fact_result=case when (c.targets->0) ? 'group_key' then 'План по утверждённым товарным группам подтверждён дневными отчётами 1С' else 'Все утверждённые SKU подтверждены дневными отчётами 1С' end,
    proof='Дневные срезы 1С: '||first_day::text||' — '||last_day::text,ai_check='achieved',ai_checked_at=now()
    where id=c.task_id and not coalesce(done,false);
   verified:=verified+1;
  elsif old_state='verified' then
   update public.tasks set done=false,result_achieved=null,closed_by=null,done_at=null,ai_check='unclear',fact_result='Повторная проверка: количество больше не подтверждает полный план',
    ai_check_note='Повторная сверка: возврат или исправление подтверждённого отчёта',ai_checked_at=now()
    where id=c.task_id and closed_by='Проверка 1С';
  end if;
  if now()>=c.control_at then
   cut_rows:='[]';cut_complete:=true;cut_issue:=not c.baseline_ready;
   for d in select generate_series(first_day,(c.control_at at time zone 'Europe/Minsk')::date,interval '1 day')::date loop
    if not exists(select 1 from public.crm_daily_sales_runs_v4 where branch=c.branch and report_day=d and source_message_at<=c.control_at)then cut_issue:=true;end if;
   end loop;
   if not exists(select 1 from public.crm_daily_sales_runs_v4 where branch=c.branch and report_day=(c.control_at at time zone 'Europe/Minsk')::date and source_message_at between c.control_at-interval '2 hours' and c.control_at)then cut_issue:=true;end if;
   for item in select value from jsonb_array_elements(c.targets)loop
    goal:=(item->>'qty')::numeric;actual:=0;
    for d in select generate_series(first_day,(c.control_at at time zone 'Europe/Minsk')::date,interval '1 day')::date loop
     actual:=actual+case when item ? 'group_key' then crm_private.task_target_quantity_v6(c.legal_key,item,d,c.control_at) else public.crm_tasks_daily_qty_asof_v4(c.legal_key,item->>'sku',d,c.control_at) end;
    end loop;
    actual:=greatest(0,actual-case when first_day=(c.approved_at at time zone 'Europe/Minsk')::date then coalesce((c.baseline->>(item->>'sku'))::numeric,0)else 0 end);
    if actual<goal then cut_complete:=false;end if;
    cut_rows:=cut_rows||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',item->>'product','target',goal,'actual',actual,'remaining',greatest(0,goal-actual))||case when item ? 'group_key' then jsonb_build_object('group_key',item->>'group_key','planned_skus',item->'planned_skus') else '{}'::jsonb end);
   end loop;
   cut_state:=case when cut_issue then 'check_error' when cut_complete then 'verified'
    when exists(select 1 from jsonb_array_elements(cut_rows)x where(x->>'actual')::numeric>0)then 'partial'else 'not_achieved'end;
   update public.crm_task_contracts_v4 set cutoff_state=cut_state,cutoff_progress=cut_rows,cutoff_checked_at=now()where task_id=c.task_id;
  end if;
  if old_state<>new_state then
   insert into public.crm_task_events_v4(task_id,kind,payload)values(c.task_id,'verification',jsonb_build_object('from',old_state,'to',new_state,'progress',rows,'issue',issue));
  end if;
  checked:=checked+1;
 end loop;
 return jsonb_build_object('checked',checked,'verified',verified);
end $function$;
