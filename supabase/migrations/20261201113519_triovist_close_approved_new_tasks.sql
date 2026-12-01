-- An approved task can be closed before its assigned manager accepts it.
create or replace function public.triovist_director_close_task_v1(p_task_id uuid, p_comment text default null)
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
  if task.status not in ('new','accepted','in_progress','waiting_21vek','awaiting_check','submitted','overdue')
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
