-- Keep the visit transaction and its existing callers compatible. Only stale
-- SKU assignments are recoverable. Validation errors for a current task still
-- roll back the entire operation.
CREATE OR REPLACE FUNCTION public.crm_visit_record_sku_results_v1(p_visit public.visits, p_task uuid, p_items jsonb, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO ''
AS $function$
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
  select * into plan from public.crm_task_contracts_v4 where task_id=p_task for share;
  if not found or plan.state='cancelled' or plan.client_id is distinct from p_visit.client_id
    or plan.week_start is distinct from date_trunc('week',p_visit.date)::date
    or public.crm_v2264_norm(plan.manager_name) is distinct from public.crm_v2264_norm(p_visit.manager_name)
    or not public.crm_tasks_access_v4(plan.client_id,plan.manager_name) then
    raise exception 'Задача по артикулам больше не относится к этому визиту.' using errcode='PVS01';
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
$function$;
revoke all on function public.crm_visit_record_sku_results_v1(public.visits,uuid,jsonb,uuid) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.crm_v2264_save_visit(p_visit jsonb, p_route_plan_id text DEFAULT NULL::text, p_task_decisions jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_email text:=lower(coalesce(auth.jwt()->>'email',''));
  v_name text;
  v_role text;
  v_input public.visits%rowtype;
  v_visit public.visits%rowtype;
  v_existing public.visits%rowtype;
  v_decision jsonb;
  v_task_id text;
  v_done boolean;
  v_reason text;
  v_new_date date;
  v_task_manager text;
  v_managed_task boolean;
  v_task_rows jsonb:='[]'::jsonb;
  v_skipped_sku_tasks jsonb:='[]'::jsonb;
  v_updated_task jsonb;
  v_duplicate boolean:=false;
  v_route_linked text;
  v_route_manager text;
  v_route_date date;
  v_route_client uuid;
begin
  select u.name,u.role into v_name,v_role
  from public.users u
  where u.id::text=coalesce(v_uid::text,'') or lower(coalesce(u.email,''))=v_email
  order by case when u.id::text=coalesce(v_uid::text,'') then 0 else 1 end
  limit 1;

  if v_uid is null or v_role not in ('manager','boss') then
    raise exception 'Нет права сохранять визиты';
  end if;

  v_input:=jsonb_populate_record(null::public.visits,coalesce(p_visit,'{}'::jsonb));
  if v_role='manager' then
    v_input:=jsonb_populate_record(v_input,jsonb_build_object('manager_id',v_uid::text,'manager_name',v_name));
  elsif v_input.manager_id is null then
    v_input:=jsonb_populate_record(v_input,jsonb_build_object('manager_id',v_uid::text,'manager_name',coalesce(v_input.manager_name,v_name)));
  end if;
  if coalesce(p_route_plan_id,'')<>'' then
    v_input:=jsonb_populate_record(v_input,jsonb_build_object('route_plan_id',p_route_plan_id));
  end if;

  if v_role='manager' and v_input.client_id is not null and not exists(
    select 1
    from public.clients c
    where c.id::text=v_input.client_id::text
      and public.crm_v2264_norm(c.manager_name)=public.crm_v2264_norm(v_name)
  ) then
    raise exception 'Клиент не закреплён за текущим менеджером';
  end if;

  if v_input.date is null or coalesce(trim(v_input.text),'')='' or coalesce(trim(v_input.result),'')='' then
    raise exception 'Не заполнены дата, описание или результат визита';
  end if;

  /*
   * v23.6.8: route-level idempotency.
   * Mobile networks can lose the successful response after the transaction has
   * already committed. On retry the route point is therefore already linked.
   * If it is linked to the SAME manager/client/date visit, return that visit and
   * continue task processing instead of attempting a second INSERT.
   */
  if coalesce(v_input.route_plan_id::text,'')<>'' then
    select rp.linked_visit_id::text,rp.manager_name,rp.visit_date::date,rp.client_id
      into v_route_linked,v_route_manager,v_route_date,v_route_client
    from public.route_plans rp
    where rp.id::text=v_input.route_plan_id::text
      and coalesce(rp.removed,false)=false
    for update;

    if not found then
      raise exception 'Маршрутная точка % не найдена или удалена',v_input.route_plan_id;
    end if;

    if v_route_date<>v_input.date
       or public.crm_v2264_norm(v_route_manager)<>public.crm_v2264_norm(v_input.manager_name) then
      raise exception 'Визит не соответствует дате или менеджеру маршрутной точки';
    end if;

    if coalesce(v_route_linked,'')<>'' then
      select v.* into v_existing
      from public.visits v
      where v.id::text=v_route_linked
        and coalesce(v.is_duplicate,false)=false
      limit 1;

      if found
         and v_existing.date=v_input.date
         and public.crm_v2264_norm(v_existing.manager_name)=public.crm_v2264_norm(v_input.manager_name)
         and (v_input.client_id is null or v_existing.client_id=v_input.client_id)
         and coalesce(v_existing.route_plan_id,'')=coalesce(v_input.route_plan_id::text,'') then
        v_visit:=v_existing;
        v_duplicate:=true;

        -- A recorded visit is a visit. GPS quality remains a separate review flag.
        update public.route_plans
        set visited=true,
            linked_at=coalesce(linked_at,now()),
            link_status=coalesce(nullif(link_status,''),'verified_visit')
        where id::text=v_input.route_plan_id::text
          and linked_visit_id::text=v_existing.id::text;
      else
        raise exception 'Эта маршрутная точка уже закрыта другим визитом';
      end if;
    end if;
  end if;

  if v_visit.id is null then
    /*
     * Existing retry protection remains for off-route visits. For a route point,
     * route_plan_id itself is the idempotency key, so text/result may differ on a
     * retry without creating a duplicate.
     */
    select v.* into v_existing
    from public.visits v
    where coalesce(v.is_duplicate,false)=false
      and left(coalesce(v.date::text,v.created_at::text),10)=left(v_input.date::text,10)
      and public.crm_v2264_norm(v.manager_name)=public.crm_v2264_norm(v_input.manager_name)
      and coalesce(v.client_id::text,'')=coalesce(v_input.client_id::text,'')
      and (
        (coalesce(v_input.route_plan_id::text,'')<>'' and coalesce(v.route_plan_id::text,'')=coalesce(v_input.route_plan_id::text,''))
        or
        (coalesce(v_input.route_plan_id::text,'')='' and coalesce(v.route_plan_id::text,'')='' and coalesce(v.text,'')=coalesce(v_input.text,'') and coalesce(v.result,'')=coalesce(v_input.result,'') and v.created_at>=now()-interval '15 minutes')
      )
    order by v.created_at desc
    limit 1;

    if found then
      v_visit:=v_existing;
      v_duplicate:=true;
      if coalesce(v_visit.route_plan_id,'')<>'' then
        update public.route_plans
        set visited=true,
            linked_visit_id=v_visit.id::text,
            linked_at=coalesce(linked_at,now()),
            link_status=coalesce(nullif(link_status,''),'verified_visit')
        where id::text=v_visit.route_plan_id
          and (linked_visit_id is null or linked_visit_id::text=v_visit.id::text);
      end if;
    else
      insert into public.visits(
        client_id,date,text,result,manager_id,manager_name,route_plan_id,
        gps_lat,gps_lng,gps_accuracy,gps_distance,gps_status,
        contact_person,goal_achieved,agreements,manager_promise,client_promise,
        objections,order_received,order_amount
      ) values (
        v_input.client_id,v_input.date,v_input.text,v_input.result,v_input.manager_id,v_input.manager_name,v_input.route_plan_id,
        v_input.gps_lat,v_input.gps_lng,v_input.gps_accuracy,v_input.gps_distance,v_input.gps_status,
        v_input.contact_person,v_input.goal_achieved,v_input.agreements,v_input.manager_promise,v_input.client_promise,
        v_input.objections,v_input.order_received,v_input.order_amount
      ) returning * into v_visit;

      if v_visit.gps_lat is not null and v_visit.gps_lng is not null then
        insert into public.gps_points(manager_name,lat,lng,accuracy,source)
        values(v_visit.manager_name,v_visit.gps_lat,v_visit.gps_lng,v_visit.gps_accuracy,'visit_v2264');
      end if;
    end if;
  end if;

  if jsonb_typeof(coalesce(p_task_decisions,'[]'::jsonb))<>'array' then
    raise exception 'Некорректный список решений по задачам';
  end if;

  for v_decision in select value from jsonb_array_elements(coalesce(p_task_decisions,'[]'::jsonb))
  loop
    if v_decision ? 'sku_outcomes' then
      begin
        perform public.crm_visit_record_sku_results_v1(v_visit,(v_decision->>'task_id')::uuid,v_decision->'sku_outcomes',v_uid);
      exception when sqlstate 'PVS01' then
        -- A superseded assignment cannot reject the visit or affect other tasks.
        v_skipped_sku_tasks:=v_skipped_sku_tasks||jsonb_build_array(v_decision->>'task_id');
      end;
      continue;
    end if;
    v_task_id:=nullif(v_decision->>'task_id','');
    v_done:=coalesce((v_decision->>'done')::boolean,false);
    v_reason:=trim(coalesce(v_decision->>'reason',''));
    v_new_date:=nullif(v_decision->>'new_date','')::date;
    if v_task_id is null then raise exception 'Не указан id задачи'; end if;

    select coalesce(nullif(trim(t.manager_name),''),c.manager_name),
           exists(select 1 from public.crm_task_contracts_v4 x where x.task_id=t.id)
           or exists(select 1 from public.crm_task_assignments_v5 a where a.task_id=t.id)
           or coalesce(v_done and t.source='must_list' and c.region='Витебск' and c.client_status='Рабочий',false)
      into v_task_manager,v_managed_task
    from public.tasks t
    left join public.clients c on c.id::text=t.client_id::text
    where t.id::text=v_task_id
    for update of t;

    if not found then raise exception 'Задача % не найдена',v_task_id; end if;
    if v_role='manager' and public.crm_v2264_norm(v_task_manager)<>public.crm_v2264_norm(v_name) then
      raise exception 'Нельзя изменить чужую задачу %',v_task_id;
    end if;

    -- Old online and offline forms may still submit manual decisions with the visit.
    -- A linked sales contract or prospect stage is changed only by its own workflow.
    if v_managed_task then continue; end if;

    if v_done then
      update public.tasks
      set done=true,done_at=coalesce(done_at,now()),closed_by=coalesce(closed_by,v_name),
          done_comment=coalesce(done_comment,'Выполнено во время визита'),
          result_achieved=coalesce(result_achieved,'yes')
      where id::text=v_task_id;
      select to_jsonb(t) into v_updated_task from public.tasks t where t.id::text=v_task_id;
    else
      if v_reason='' or v_new_date is null then
        raise exception 'Для невыполненной задачи % нужны причина и новая дата',v_task_id;
      end if;
      -- Retry-safe: do not append the same visit failure note repeatedly.
      update public.tasks
      set text=case
            when coalesce(text,'') like '%❌ Не выполнено ('||left(v_visit.date::text,10)||'):%'
              then text
            else coalesce(text,'')||' | ❌ Не выполнено ('||left(v_visit.date::text,10)||'): '||v_reason||' → предложен перенос на '||v_new_date::text
          end,
          due_date=v_new_date,review_status='pending'
      where id::text=v_task_id;
      select to_jsonb(t) into v_updated_task from public.tasks t where t.id::text=v_task_id;
    end if;
    v_task_rows:=v_task_rows||jsonb_build_array(v_updated_task);
  end loop;

  return jsonb_build_object(
    'visit',to_jsonb(v_visit),
    'tasks',v_task_rows,
    'skipped_sku_tasks',v_skipped_sku_tasks,
    'route_plan_id',v_visit.route_plan_id,
    'duplicate',v_duplicate,
    'idempotent_retry',v_duplicate
  );
end;
$function$;
