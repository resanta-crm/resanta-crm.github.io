create or replace function public.crm_visit_record_sku_results_v1(
  p_visit public.visits, p_task uuid, p_items jsonb, p_actor uuid
) returns void
language plpgsql
security invoker
set search_path=''
as $$
declare
  plan public.crm_task_contracts_v4;
  item jsonb;
  target jsonb;
  sku text;
  result text;
  reason text;
  note text;
  next_date date;
  visit_targets jsonb;
  submitted text[]:='{}';
  items jsonb:='[]';
  previous_items jsonb;
begin
  select * into plan from public.crm_task_contracts_v4 where task_id=p_task;
  if not found or plan.state='cancelled' or plan.client_id is distinct from p_visit.client_id
    or plan.week_start is distinct from date_trunc('week',p_visit.date)::date
    or public.crm_v2264_norm(plan.manager_name) is distinct from public.crm_v2264_norm(p_visit.manager_name)
    or not public.crm_tasks_access_v4(plan.client_id,plan.manager_name) then
    raise exception 'Задача по артикулам больше не относится к этому визиту. Обновите CRM.';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'Укажите итоги по утверждённым артикулам.';
  end if;
  -- 1C verifies the group, but the visit form records the originally approved SKUs.
  -- Group substitutes in match_skus are valid for 1C only.
  select jsonb_agg(case when approved.sku is null then p.value else
      jsonb_build_object('sku',approved.sku,'product',original.item->>'product','qty',original.item->'qty')
    end)
  into visit_targets
  from public.tasks t
  cross join jsonb_array_elements(plan.targets) p
  left join lateral jsonb_array_elements_text(
    case when jsonb_typeof(p.value->'planned_skus')='array'
      then p.value->'planned_skus' else '[]'::jsonb end
  ) approved(sku) on true
  left join lateral (
    select a.value as item
    from jsonb_array_elements(case when jsonb_typeof(t.ai_stock_items)='array'
      then t.ai_stock_items else '[]'::jsonb end) a
    where a.value->>'sku'=approved.sku
    limit 1
  ) original on true
  where t.id=p_task;

  if jsonb_array_length(p_items)<>jsonb_array_length(visit_targets) then
    raise exception 'Укажите итог по каждому утверждённому артикулу.';
  end if;

  for item in select value from jsonb_array_elements(p_items) order by value->>'sku'
  loop
    sku:=item->>'sku';
    select p.value into target from jsonb_array_elements(visit_targets) p where p.value->>'sku'=sku;
    if not found or sku=any(submitted) then
      raise exception 'Список утверждённых артикулов изменился. Обновите CRM.';
    end if;
    submitted:=array_append(submitted,sku);
    result:=item->>'result';
    reason:=nullif(btrim(item->>'reason'),'');
    note:=nullif(btrim(item->>'comment'),'');
    next_date:=null;

    if result is null or result not in ('sent_to_1c','refused','follow_up') then
      raise exception 'Выберите итог по артикулу %.',sku;
    end if;
    if result='refused' and (reason is null or length(reason)>500) then
      raise exception 'Укажите причину отказа по артикулу % (до 500 знаков).',sku;
    end if;
    if result='follow_up' then
      if coalesce(item->>'next_date','') !~ '^\d{4}-\d{2}-\d{2}$' then
        raise exception 'Укажите дату следующего контакта по артикулу %.',sku;
      end if;
      next_date:=(item->>'next_date')::date;
      if next_date<p_visit.date then
        raise exception 'Дата следующего контакта по артикулу % не может быть раньше визита.',sku;
      end if;
    end if;
    if length(note)>500 then
      raise exception 'Комментарий по артикулу % должен быть до 500 знаков.',sku;
    end if;

    items:=items||jsonb_build_array(jsonb_build_object(
      'sku',sku,'product',target->>'product','plan',target->'qty','result',result,
      'reason',case when result='refused' then reason end,'next_date',next_date,'comment',note
    ));
  end loop;

  insert into public.crm_task_events_v4 (task_id,kind,actor_id,payload)
  values(p_task,'visit_sku_results',p_actor,jsonb_build_object(
    'visit_id',p_visit.id,'visit_date',p_visit.date,'manager_name',p_visit.manager_name,'items',items
  ))
  on conflict (task_id,(payload->>'visit_id')) where kind='visit_sku_results' do nothing;

  if not found then
    -- Product and plan are server-derived metadata. A retry of a prior version
    -- must compare the manager's inputs without rewriting stored history.
    select jsonb_agg(x.value - array['product','plan'] order by x.value->>'sku') into previous_items
    from public.crm_task_events_v4 e cross join jsonb_array_elements(e.payload->'items') x
    where e.task_id=p_task and e.kind='visit_sku_results' and e.payload->>'visit_id'=p_visit.id::text;
    if previous_items is distinct from (
      select jsonb_agg(x.value - array['product','plan'] order by x.value->>'sku')
      from jsonb_array_elements(items) x
    ) then
      raise exception 'По этому визиту уже сохранены другие итоги по артикулам.';
    end if;
  end if;
end;
$$;
revoke all on function public.crm_visit_record_sku_results_v1(public.visits,uuid,jsonb,uuid) from public,anon,authenticated;
