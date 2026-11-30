-- Calendar entries share the existing personal reminder queue and delivery worker.
alter table public.crm_ai360_reminders_v1 add column event_at timestamptz;
alter table public.crm_ai360_reminders_v1 drop constraint crm_ai360_reminders_v1_source_check;
alter table public.crm_ai360_reminders_v1 add constraint crm_ai360_reminders_v1_source_check
check ((source='lera_agent360_confirmed_v1' and event_at is null)
    or (source='calendar_personal_v1' and event_at is not null and event_at>=due_at));
create index crm_calendar_personal_reminders_owner_day_v1
on public.crm_ai360_reminders_v1(owner_id,event_at,id) where source='calendar_personal_v1' and status<>'cancelled';

create function crm_ai360_private.calendar_telegram_ready_v1(p_owner uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select exists(select 1 from public.users u where u.id=p_owner and u.role in('boss','manager') and u.id in(
  '544fb1e2-ef70-44de-bc62-e0e1596a4bfc','a24954b8-2fe1-4852-b629-d8f351e1bd36','ba55dfe5-7e48-4f1f-b40e-674c7752fe1a',
  '19dd9943-99ae-47c4-a39c-4f82a11059a6','3d935a76-c6fe-44b6-b248-fcbe58c6bf1c','4fd79fa0-232d-4768-8099-25f47923cc4f',
  '6efa656e-45c6-473d-a853-89eccb9ee43a','9076ccde-a8cc-47e3-b71e-c31170b693ff'))
 and exists(select 1 from public.crm_telegram_bindings b where b.user_id=p_owner and b.active and b.chat_id>0)
$$;
revoke all on function crm_ai360_private.calendar_telegram_ready_v1(uuid) from public,anon,authenticated;

create function public.crm_calendar_personal_list_v1(p_from timestamptz,p_to timestamptz)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare owner uuid:=auth.uid(); items jsonb;
begin
 if not public.crm_calendar_access_v2() then raise exception 'calendar_not_allowed' using errcode='42501';end if;
 if p_from is null or p_to is null or p_to<=p_from or p_to>p_from+interval '62 days' then raise exception 'invalid_calendar_range';end if;
 select coalesce(jsonb_agg(to_jsonb(r) order by r.event_at,r.id),'[]'::jsonb) into items
 from (select id,title,event_at,due_at,status from public.crm_ai360_reminders_v1
 where owner_id=owner and source='calendar_personal_v1' and status<>'cancelled'
 and event_at>=p_from and event_at<p_to order by event_at,id limit 300) r;
 return jsonb_build_object('items',items,'telegram_ready',crm_ai360_private.calendar_telegram_ready_v1(owner));
end $$;
revoke all on function public.crm_calendar_personal_list_v1(timestamptz,timestamptz) from public,anon;
grant execute on function public.crm_calendar_personal_list_v1(timestamptz,timestamptz) to authenticated;

create function public.crm_calendar_personal_save_v1(p_id uuid,p_title text,p_event_at timestamptz,p_lead integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare owner uuid:=auth.uid(); reminder public.crm_ai360_reminders_v1; title_text text:=btrim(p_title); due timestamptz;
begin
 if not public.crm_calendar_access_v2() then raise exception 'calendar_not_allowed' using errcode='42501';end if;
 if p_id is null or coalesce(length(title_text),0) not between 3 and 160 or p_event_at is null
    or p_lead is null or p_lead not in(0,5,10,15,30,60,120,1440) then raise exception 'invalid_reminder';end if;
 due:=p_event_at-make_interval(mins=>p_lead);
 select * into reminder from public.crm_ai360_reminders_v1 where id=p_id and owner_id=owner and source='calendar_personal_v1';
 if found and (reminder.title,reminder.event_at,reminder.due_at) is distinct from (title_text,p_event_at,due) then
  raise exception 'reminder_request_changed';
 end if;
 if not found then
  if due<=now() or p_event_at>now()+interval '90 days' then raise exception 'reminder_time_outside_range';end if;
  insert into public.crm_ai360_reminders_v1(id,owner_id,title,details,event_at,due_at,source)
  values(p_id,owner,title_text,'Событие · '||to_char(timezone('Europe/Moscow',p_event_at),'DD.MM.YYYY HH24:MI')||' (МСК)',
    p_event_at,due,'calendar_personal_v1')
  on conflict(owner_id,due_at,title) do update set id=excluded.id,event_at=excluded.event_at,details=excluded.details,
    status='pending',attempted_at=null,delivered_at=null,telegram_message_id=null,error_reason=null
  where crm_ai360_reminders_v1.status='cancelled' and crm_ai360_reminders_v1.source='calendar_personal_v1'
  returning * into reminder;
  if not found then
   select * into reminder from public.crm_ai360_reminders_v1 where owner_id=owner and source='calendar_personal_v1'
    and title=title_text and due_at=due and event_at=p_event_at and status<>'cancelled';
   if not found then raise exception 'reminder_duplicate';end if;
  end if;
 end if;
 return jsonb_build_object('id',reminder.id,'title',reminder.title,'event_at',reminder.event_at,
  'due_at',reminder.due_at,'status',reminder.status,
  'telegram_ready',crm_ai360_private.calendar_telegram_ready_v1(owner));
end $$;
revoke all on function public.crm_calendar_personal_save_v1(uuid,text,timestamptz,integer) from public,anon;
grant execute on function public.crm_calendar_personal_save_v1(uuid,text,timestamptz,integer) to authenticated;
