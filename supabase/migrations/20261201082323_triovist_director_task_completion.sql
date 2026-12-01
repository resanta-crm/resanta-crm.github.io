-- Administrative closure stores the manager's decision alongside the independently reconciled 1C result.
alter table public.triovist_ai_tasks
  add column if not exists director_closed_at timestamptz,
  add column if not exists director_closed_by text;

create function public.triovist_director_close_task_v1(p_task_id uuid, p_comment text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor record;
  task public.triovist_ai_tasks%rowtype;
  note text := nullif(left(btrim(p_comment),3000),'');
begin
  select * into actor from public.triovist_content_actor();
  if (actor.actor_role='boss' and actor.actor_email in ('payushin_ar@resanta.ru','sidarovich_kn@resanta.ru')) is not true then
    raise exception 'Закрыть задачу может руководитель' using errcode = '42501';
  end if;
  select * into task from public.triovist_ai_tasks where id=p_task_id for update;
  if not found then raise exception 'Задача не найдена'; end if;
  if task.director_closed_at is not null then return to_jsonb(task); end if;
  if task.status not in ('accepted','in_progress','waiting_21vek','awaiting_check','submitted','overdue')
    then raise exception 'Эту задачу нельзя закрыть из текущего статуса'; end if;

  update public.triovist_ai_tasks
  set director_closed_at=now(),director_closed_by=actor.actor_email,
    leader_comment=coalesce(note,leader_comment),updated_at=now()
  where id=task.id returning * into task;
  insert into public.triovist_ai_task_events(task_id,event_type,old_status,new_status,comment,payload,actor_email,actor_name)
  values(task.id,'director_close',task.status,task.status,note,'{}'::jsonb,actor.actor_email,actor.actor_name);
  return to_jsonb(task);
end;
$$;
revoke all on function public.triovist_director_close_task_v1(uuid,text) from public,anon;
grant execute on function public.triovist_director_close_task_v1(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION public.triovist_tasks_action(p_task_id uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  a record;
  t public.triovist_ai_tasks%rowtype;
  v_action text:=lower(trim(coalesce(p_action,'')));
  v_old text;
  v_new text;
  v_comment text:=nullif(left(trim(coalesce(p_payload->>'comment','')),3000),'');
  v_is_leader boolean:=false;
  v_is_owner boolean:=false;
  v_due date;
  v_target numeric;
begin
  select * into a from public.triovist_content_actor();
  if a.actor_email is null then raise exception 'Пользователь не найден'; end if;

  select * into t from public.triovist_ai_tasks where id=p_task_id for update;
  if not found then raise exception 'Задача не найдена'; end if;

  v_is_leader:=a.actor_role='boss' and a.actor_email in ('payushin_ar@resanta.ru','sidarovich_kn@resanta.ru');
  v_is_owner:=a.actor_scope='triovist' and a.actor_email=t.manager_email;
  if not v_is_leader and not v_is_owner then raise exception 'Нет доступа к задаче'; end if;

  if t.director_closed_at is not null and v_action<>'comment' then
    raise exception 'Задача закрыта руководителем';
  end if;

  v_old:=t.status;
  v_new:=t.status;

  if v_action='approve' then
    if not v_is_leader or a.actor_email<>'payushin_ar@resanta.ru' then raise exception 'Согласование задач ИИ доступно только Паюшину'; end if;
    if t.status<>'pending_approval' then raise exception 'Задача уже согласована или закрыта'; end if;
    v_new:='new';
  elsif v_action='cancel' then
    if not v_is_leader then raise exception 'Отмена доступна руководителю'; end if;
    v_new:='cancelled';
  elsif v_action='not_relevant' then
    if not v_is_leader then raise exception 'Статус доступен руководителю'; end if;
    v_new:='not_relevant';
  elsif v_action='accept' then
    if not v_is_owner then raise exception 'Принять задачу может ответственный менеджер'; end if;
    if t.status<>'new' then raise exception 'Задача ещё не согласована или уже принята'; end if;
    v_new:='accepted';
  elsif v_action='start' or v_action='continue' then
    if not v_is_owner and not v_is_leader then raise exception 'Нет права начать задачу'; end if;
    if v_action='start' and t.status not in ('accepted','new') then raise exception 'Сначала примите задачу'; end if;
    if v_action='continue' and t.status not in ('partial','overdue','awaiting_check','waiting_21vek','in_progress') then raise exception 'Эту задачу нельзя продолжить из текущего статуса'; end if;
    v_new:='in_progress';
  elsif v_action='waiting_21vek' then
    if not v_is_owner then raise exception 'Статус доступен ответственному менеджеру'; end if;
    if t.status not in ('in_progress','partial','overdue') then raise exception 'Сначала начните работу по задаче'; end if;
    v_new:='waiting_21vek';
  elsif v_action='submit_check' then
    if not v_is_owner then raise exception 'Отправить на проверку может ответственный менеджер'; end if;
    if t.status not in ('in_progress','waiting_21vek','partial','overdue') then raise exception 'Задача ещё не находится в работе'; end if;
    v_new:='awaiting_check';
  elsif v_action='comment' then
    null;
  elsif v_action='edit' then
    if not v_is_leader or a.actor_email<>'payushin_ar@resanta.ru' then raise exception 'Редактирование задач ИИ доступно только Паюшину'; end if;
    if t.status<>'pending_approval' then
      raise exception 'Цифровой план можно менять только до согласования задачи';
    end if;
    if nullif(trim(coalesce(p_payload->>'target_revenue','')),'') is not null then
      begin
        v_target:=replace(replace(trim(p_payload->>'target_revenue'),' ',''),',','.')::numeric;
      exception when others then
        raise exception 'Некорректная сумма плана';
      end;
      if v_target<=0 then raise exception 'План должен быть больше 0'; end if;
      if v_target>100000000 then raise exception 'Слишком большая сумма плана'; end if;
    else
      v_target:=t.target_revenue;
    end if;
  else
    raise exception 'Неизвестное действие';
  end if;

  if nullif(p_payload->>'due_date','') is not null then
    begin v_due:=(p_payload->>'due_date')::date;
    exception when others then raise exception 'Некорректная дата'; end;
  else
    v_due:=t.due_date;
  end if;

  update public.triovist_ai_tasks
  set status=v_new,
      title=case when v_action='edit' then coalesce(nullif(left(trim(p_payload->>'title'),500),''),title) else title end,
      task_text=case when v_action='edit' then coalesce(nullif(left(trim(p_payload->>'task_text'),4000),''),task_text) else task_text end,
      expected_result=case
        when v_action='edit' and nullif(trim(coalesce(p_payload->>'target_revenue','')),'') is not null then
          'Получить согласованный руководителем план не менее '||to_char(v_target,'FM999999990D00')||
          ' BYN по '||
          case when coalesce(commercial_context->>'task_scope','')='group' then 'группе' else 'подгруппе' end||
          ' до конца месяца. Остаток 21vek не является целевым объёмом продаж.'||
          case when coalesce((commercial_context->>'listing_problem_count')::int,0)>0 then
            ' Листинг: выполнить целевые действия по TOP-60/TOP-30, зафиксированные в задаче.'
          else '' end
        when v_action='edit' then coalesce(nullif(left(trim(p_payload->>'expected_result'),2000),''),expected_result)
        else expected_result
      end,
      criteria=case when v_action='edit' then coalesce(nullif(left(trim(p_payload->>'criteria'),2000),''),criteria) else criteria end,
      target_revenue=case when v_action='edit' then coalesce(v_target,target_revenue) else target_revenue end,
      commercial_context=case
        when v_action='edit' and nullif(trim(coalesce(p_payload->>'target_revenue','')),'') is not null then
          jsonb_set(
            jsonb_set(coalesce(commercial_context,'{}'::jsonb),'{target_revenue}',to_jsonb(v_target),true),
            '{target_source}',to_jsonb('leader_manual'::text),true
          ) || jsonb_build_object('manual_target_revenue',v_target,'manual_target_updated_at',now(),'manual_target_updated_by',a.actor_email)
        else commercial_context
      end,
      due_date=case when v_action='edit' then v_due else due_date end,
      manager_comment=case when v_is_owner and v_comment is not null then v_comment else manager_comment end,
      leader_comment=case when v_is_leader and v_comment is not null then v_comment else leader_comment end,
      proof_url=case when v_is_owner and nullif(trim(coalesce(p_payload->>'proof_url','')),'') is not null
                     then left(trim(p_payload->>'proof_url'),2000) else proof_url end,
      accepted_at=case when v_action='accept' then now() else accepted_at end,
      started_at=case when v_action in ('start','continue') then coalesce(started_at,now()) else started_at end,
      submitted_at=case when v_action='submit_check' then now() else submitted_at end,
      closed_at=case when v_new in ('cancelled','not_relevant') then now() else closed_at end,
      updated_at=now()
  where id=t.id;

  insert into public.triovist_ai_task_events(task_id,event_type,old_status,new_status,comment,payload,actor_email,actor_name)
  values(t.id,v_action,v_old,v_new,v_comment,coalesce(p_payload,'{}'::jsonb),a.actor_email,a.actor_name);

  return (select to_jsonb(x) from public.triovist_ai_tasks x where x.id=t.id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_month_summary_v23647(p_month date DEFAULT (date_trunc('month'::text, (CURRENT_DATE)::timestamp with time zone))::date, p_manager_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a record; v_month date:=date_trunc('month',coalesce(p_month,current_date))::date; v_filter text:=lower(trim(coalesce(p_manager_email,''))); v_rows jsonb; v_policy record;
begin
 select * into a from public.triovist_content_actor();
 if a.actor_email is null then raise exception 'Пользователь не найден'; end if;
 if a.actor_role='boss' and a.actor_email in ('payushin_ar@resanta.ru','sidarovich_kn@resanta.ru') then
   if v_filter not in ('','aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru') then raise exception 'Некорректный менеджер'; end if;
 elsif a.actor_scope='triovist' and a.actor_email in ('aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru') then v_filter:=a.actor_email;
 else raise exception 'Нет доступа'; end if;
 select * into v_policy from public.triovist_motivation_policy where active order by effective_from desc limit 1;
 with managers as (
   select * from (values ('aleksandrenko_av@resanta.ru','Александренко'),('krishtal_na@resanta.ru','Кришталь')) x(email,name)
   where v_filter='' or email=v_filter
 ), calc as (
   select m.email,m.name,
     count(t.id)::int total,
     count(t.id) filter(where t.status='verified')::int verified,
     count(t.id) filter(where t.status='partial')::int partial,
     count(t.id) filter(where t.status in ('cancelled','not_relevant'))::int excluded,
     count(t.id) filter(where t.status in ('not_achieved','overdue'))::int failed,
     count(t.id) filter(where t.director_closed_at is null and t.status in ('new','accepted','in_progress','waiting_21vek','awaiting_check','pending_approval'))::int open_count,
     coalesce(sum(case when t.status='verified' then 100 when t.status='partial' then 50 when t.status in ('cancelled','not_relevant') then 0 else 0 end),0)::numeric points,
     count(t.id) filter(where t.status not in ('cancelled','not_relevant'))::int denominator
   from managers m left join public.triovist_ai_tasks t on t.manager_email=m.email and t.period_month=v_month group by m.email,m.name
 ), scored as (
   select *,case when denominator>0 then round(points/denominator,2) else 0 end score from calc
 )
 select coalesce(jsonb_agg(jsonb_build_object('manager_email',email,'manager_name',name,'total',total,'verified',verified,'partial',partial,'excluded',excluded,'failed',failed,'open',open_count,'score',score,'task_kpi_rate',case when score>=90 then 0.001 when score>=80 then 0.0007 when score>=60 then 0.0004 else 0 end,'closed',exists(select 1 from public.triovist_month_closures c where c.period_month=v_month and c.manager_email=email)) order by name),'[]'::jsonb) into v_rows from scored;
 return jsonb_build_object('month',v_month,'managers',v_rows,'policy',jsonb_build_object('base_rate',coalesce(v_policy.base_rate,0.015),'max_kpi_rate',coalesce(v_policy.max_kpi_rate,0.005),'task_kpi_max',coalesce(v_policy.task_kpi_max,0.001)));
end $function$;
