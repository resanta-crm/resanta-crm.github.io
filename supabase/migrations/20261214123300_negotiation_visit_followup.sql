alter table public.crm_negotiation_training_v1
  add column visit_followup jsonb,
  add column followup_state text not null default 'pending'
    check (followup_state in ('pending','working','ready','failed')),
  add column speaker_retry text check (speaker_retry in ('queued','improved','unchanged','failed')),
  add column transcript_previous jsonb;

update public.crm_negotiation_training_v1 set followup_state='failed'
  where workspace='production' and audio_state='ready' and created_at<now()-interval '45 days';

create index crm_negotiation_followup_pending_v1
  on public.crm_negotiation_training_v1 (created_at)
  where workspace='production' and audio_state='ready' and followup_state='pending';

create view crm_private.negotiation_client_visits_v1 with (security_invoker=true) as
  select v.id,v.client_id,v.manager_id,v.date,v.result,v.order_amount,v.created_at,
    (coalesce(v.order_received,false) or coalesce(v.result,'') ~* '(^|[^а-я])заказ([^а-я]|$)') as has_order
  from public.visits v
  where v.client_id is not null and not coalesce(v.is_duplicate,false)
    and nullif(btrim(v.result),'') is not null
    and v.result !~* '(звонок|не застал|офис|не состоял)';
revoke all on crm_private.negotiation_client_visits_v1 from public,anon,authenticated;
grant select on crm_private.negotiation_client_visits_v1 to service_role;

create function public.crm_negotiation_visit_effectiveness_v1(
  p_actor uuid,p_manager uuid,p_from date,p_to date,p_offset integer default 0
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  actor public.users;
  result jsonb;
begin
  select * into actor from public.users u where u.id=p_actor;
  if actor.id is null or actor.access_scope is distinct from 'standard'
      or actor.region is distinct from 'Витебск' or actor.role not in ('manager','boss')
      or (actor.role='manager' and coalesce(p_manager,p_actor)<>p_actor) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_manager is not null and not exists(select 1 from public.users u
    where u.id=p_manager and u.region=actor.region and u.access_scope='standard'
      and u.role='manager') then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>p_to or p_to-p_from>366 then
    raise exception 'invalid_period' using errcode='22023';
  end if;

  with staff as materialized (
    select u.id,u.name from public.users u
    where u.region=actor.region and u.access_scope='standard' and u.role='manager'
      and (actor.role='boss' or u.id=actor.id)
  ), chosen as (
    select * from staff where p_manager is null or id=p_manager
  ), recorded as materialized (
    select n.* from public.crm_negotiation_training_v1 n join chosen s on s.id=n.owner_id
    where n.workspace='production' and (n.audio_parts is not null or n.audio_state='ready')
      and n.created_at >= (p_from::timestamp at time zone 'Europe/Minsk')
      and n.created_at < ((p_to+1)::timestamp at time zone 'Europe/Minsk')
  ), visits as materialized (
    select v.*,s.name as manager_name,c.name as client_name from crm_private.negotiation_client_visits_v1 v
    join chosen s on s.id=v.manager_id
    join public.clients c on c.id=v.client_id
    where v.date between p_from and p_to
  ), combined as (
    select v.id as visit_id,v.date as day,v.manager_name,v.client_name,v.result,v.has_order,
      n.id as recording_id,n.audio_state,n.visit_followup as forecast,
      n.review->'visit_brief'->>'action' as coaching_action,v.created_at as sort_at
    from visits v
    left join lateral (
      select n.id,n.audio_state,n.visit_followup,n.review from public.crm_negotiation_training_v1 n
      where n.workspace='production' and n.owner_id=v.manager_id and n.visit_id=v.id
        and (n.audio_parts is not null or n.audio_state='ready')
      order by (n.visit_followup is not null) desc,n.created_at desc,n.id desc limit 1
    ) n on true
    union all
    select null,(n.created_at at time zone 'Europe/Minsk')::date,n.manager_name,n.prospect_name,
      null,null,n.id,n.audio_state,n.visit_followup,n.review->'visit_brief'->>'action',n.created_at
    from recorded n
    where not exists(select 1 from visits v where v.id=n.visit_id and v.manager_id=n.owner_id)
  ), paged as (
    select * from combined order by day desc,sort_at desc,visit_id,recording_id
    limit 31 offset greatest(0,coalesce(p_offset,0))
  )
  select jsonb_build_object(
    'managers',coalesce((select jsonb_agg(to_jsonb(s) order by s.name) from staff s),'[]'::jsonb),
    'metrics',(select jsonb_build_object(
      'visits',count(*) filter(where visit_id is not null),
      'covered',count(*) filter(where visit_id is not null and recording_id is not null),
      'orders',count(*) filter(where has_order),
      'forecasts',count(*) filter(where forecast->>'outlook' in ('possible','agreed_next_step'))
    ) from combined),
    'rows',coalesce((select jsonb_agg(to_jsonb(p)-'sort_at' order by day desc,sort_at desc,visit_id,recording_id) from paged p),'[]'::jsonb)
  ) into result;
  return result;
end $$;
revoke all on function public.crm_negotiation_visit_effectiveness_v1(uuid,uuid,date,date,integer) from public,anon,authenticated;
grant execute on function public.crm_negotiation_visit_effectiveness_v1(uuid,uuid,date,date,integer) to service_role;

create function crm_private.negotiation_recording_gaps_v1(p_day date)
returns table(manager_name text,visits bigint,recordings bigint) language sql stable set search_path='' as $$
  with staff as (
    select id,name from public.users where region='Витебск' and access_scope='standard' and role='manager'
  ), visited as (
    select v.manager_id,count(*) as total from crm_private.negotiation_client_visits_v1 v
    join staff s on s.id=v.manager_id
    where v.date between p_day-2 and p_day-1
    group by v.manager_id
  ), recorded as (
    select n.owner_id,count(distinct coalesce(n.visit_id,n.id)) as total
    from public.crm_negotiation_training_v1 n join staff s on s.id=n.owner_id
    where n.workspace='production' and (n.audio_parts is not null or n.audio_state='ready')
      and n.created_at >= ((p_day-2)::timestamp at time zone 'Europe/Minsk')
      and n.created_at < (p_day::timestamp at time zone 'Europe/Minsk')
    group by n.owner_id
  )
  select s.name,v.total,coalesce(r.total,0) from staff s join visited v on v.manager_id=s.id
  left join recorded r on r.owner_id=s.id
  where coalesce(r.total,0)<4 and coalesce(r.total,0)<v.total;
$$;
revoke all on function crm_private.negotiation_recording_gaps_v1(date) from public,anon,authenticated;

create table crm_private.negotiation_gap_notices_v1(
  recipient_id uuid not null,
  report_day date not null,
  message_id uuid not null unique,
  primary key(recipient_id,report_day)
);
alter table crm_private.negotiation_gap_notices_v1 enable row level security;
revoke all on crm_private.negotiation_gap_notices_v1 from public,anon,authenticated;

create function crm_private.send_negotiation_gap_notices_v1()
returns integer language plpgsql security definer set search_path='' as $$
declare
  report_day date := timezone('Europe/Minsk',now())::date;
  recipient uuid;
  room uuid;
  message uuid;
  rooms_key text;
  gaps text;
  sent integer := 0;
begin
  select string_agg(format('%s — визитов %s, записей %s',g.manager_name,g.visits,g.recordings),E'\n' order by g.manager_name)
    into gaps from crm_private.negotiation_recording_gaps_v1(report_day) g;
  if gaps is null then return 0; end if;

  for recipient in select u.id from public.users u join public.connect_permissions_v1 p on p.user_id=u.id
    where u.id in ('544fb1e2-ef70-44de-bc62-e0e1596a4bfc','ba55dfe5-7e48-4f1f-b40e-674c7752fe1a')
      and u.role='boss' and u.region='Витебск' and u.access_scope='standard'
      and p.chat_enabled and public.connect_active_staff_v1(u.id)
  loop
    message := gen_random_uuid();
    insert into crm_private.negotiation_gap_notices_v1 values(recipient,report_day,message)
      on conflict do nothing;
    if not found then continue; end if;

    rooms_key := 'crm-negotiations:'||recipient::text;
    insert into public.connect_rooms_v1(kind,title,direct_key)
      values('direct','Контроль переговоров',rooms_key)
      on conflict(direct_key) do nothing;
    select id into strict room from public.connect_rooms_v1
      where direct_key=rooms_key and kind='direct';
    if exists(select 1 from public.connect_room_members_v1 m where m.room_id=room and m.user_id<>recipient) then
      raise exception 'invalid_negotiation_private_room';
    end if;
    insert into public.connect_room_members_v1(room_id,user_id,role)
      values(room,recipient,'member') on conflict do nothing;
    insert into public.connect_messages_v1(id,room_id,sender_id,body) values(message,room,null,
      'Контроль переговоров · '||to_char(report_day-2,'DD.MM.YYYY')||' — '||to_char(report_day-1,'DD.MM.YYYY')||
      E'\n\n'||gaps||E'\n\nУточните причину и откройте «Переговоры → Эффективность продаж», чтобы сверить визиты с записями.');
    perform public.connect_enqueue_v2('message:'||message,message,room,null,recipient,'message',now()+interval '1 day');
    sent := sent+1;
  end loop;
  return sent;
end $$;
revoke all on function crm_private.send_negotiation_gap_notices_v1() from public,anon,authenticated;

select cron.schedule('crm-negotiation-recording-gaps-v1','0 6 * * *',
  'select crm_private.send_negotiation_gap_notices_v1()');

create or replace function crm_private.crm_negotiation_worker_dispatch_v1()
returns bigint language sql security definer set search_path='' as $$
  select net.http_post(
    url:='https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/crm-negotiation-training-v1',
    headers:=jsonb_build_object('x-crm-negotiation-worker',decrypted_secret),
    timeout_milliseconds:=90000
  )
  from vault.decrypted_secrets where name='crm_negotiation_worker_v1'
    and exists(select 1 from public.crm_negotiation_training_v1
      where busy_until<=now() and (
        ((audio_state='queued' or speaker_retry='queued' or (audio_state in ('ready','error') and job_id is not null))
          and next_poll_at<=now())
        or (workspace='production' and audio_state='ready' and followup_state='pending'
          and speaker_retry is distinct from 'queued')
      ));
$$;
