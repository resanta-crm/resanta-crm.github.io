-- A decision to stop work and a shipment verified by 1C are separate facts.
create function public.crm_task_director_close_v1(p_task uuid, p_comment text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.users;
 agreement public.crm_task_contracts_v4;
 task public.tasks;
 comment_text text := btrim(coalesce(p_comment,''));
begin
 select * into actor from public.users where id=(select auth.uid());
 if actor.role is distinct from 'boss' or not coalesce(actor.region in ('Витебск','Все филиалы'),false)
    or coalesce(actor.access_scope,'standard') in ('triovist','payment_executor','service_manager') then
  raise exception 'TASK_DIRECTOR_CLOSE_FORBIDDEN' using errcode='42501';
 end if;
 if length(comment_text) not between 5 and 2000 then raise exception 'TASK_DIRECTOR_COMMENT_REQUIRED'; end if;
 select * into agreement from public.crm_task_contracts_v4 where task_id=p_task for update;
 if not found or not public.crm_tasks_access_v4(agreement.client_id,agreement.manager_name) then
  raise exception 'TASK_DIRECTOR_CLOSE_FORBIDDEN' using errcode='42501';
 end if;
 select * into task from public.tasks where id=p_task for update;
 if task.done and task.closed_by='Руководитель · без 1С' then
  return jsonb_build_object('task',to_jsonb(task),'reused',true);
 end if;
 if now()<=agreement.control_at or coalesce(task.done,false)
    or coalesce(task.review_status,'') in ('pending','stale_review')
    or agreement.state in ('verified','cancelled') or exists (
      select 1 from public.crm_task_assignments_v5 a where a.task_id=p_task and (a.cancelled or a.completed_at is not null)
    ) then raise exception 'TASK_DIRECTOR_CLOSE_NOT_OVERDUE'; end if;
 update public.tasks set done=true, done_at=now(), closed_by='Руководитель · без 1С',
   result_achieved=null, done_comment=comment_text
 where id=p_task returning * into task;
 insert into public.crm_task_events_v4(task_id,kind,actor_id,payload)
 values(p_task,'director_closed',actor.id,jsonb_build_object('comment',comment_text,'author',actor.name));
 return jsonb_build_object('task',to_jsonb(task),'reused',false);
end $$;
revoke all on function public.crm_task_director_close_v1(uuid,text) from public,anon;
grant execute on function public.crm_task_director_close_v1(uuid,text) to authenticated;

-- New free-form negotiations have an exact client identity. Older notes are
-- used only when their original owner and an unambiguous exact name match.
alter table public.negotiations add column client_id uuid references public.clients(id);
create index crm_negotiations_client_date_v1 on public.negotiations(client_id,created_at desc) where client_id is not null;
create index crm_negotiations_legacy_name_v1 on public.negotiations(manager_name,public.crm_client_key(client_name),created_at desc) where client_id is null;
create function crm_private.crm_scope_negotiation_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare actor public.users; client public.clients;
begin
 if auth.uid() is null then return new;end if;
 select * into actor from public.users where id=(select auth.uid());
 if tg_op='UPDATE' and old.client_id is distinct from new.client_id then
  raise exception 'NEGOTIATION_CLIENT_FORBIDDEN' using errcode='42501';
 end if;
 if new.client_id is null then
  if tg_op='INSERT' then
   new.manager_name:=actor.name;
   new.created_at:=now();
  end if;
  return new;
 end if;
 select * into client from public.clients where id=new.client_id;
 if client.id is null or coalesce(client.is_archived,false) or coalesce(client.to_delete,false)
    or coalesce(actor.access_scope,'standard') in ('triovist','payment_executor','service_manager')
    or not coalesce(actor.role='manager' and actor.name=client.manager_name
      or actor.role='boss' and (actor.region='Все филиалы' or actor.region=client.region),false) then
  raise exception 'NEGOTIATION_CLIENT_FORBIDDEN' using errcode='42501';
 end if;
 new.client_name:=client.name;
 if tg_op='INSERT' then
  new.manager_name:=actor.name;
  new.created_at:=now();
 else
  new.manager_name:=old.manager_name;
  new.created_at:=old.created_at;
 end if;
 return new;
end $$;
revoke all on function crm_private.crm_scope_negotiation_v1() from public,anon,authenticated;
create trigger crm_scope_negotiation_v1 before insert or update on public.negotiations
 for each row execute function crm_private.crm_scope_negotiation_v1();

create function public.crm_task_planning_feedback_v1(p_route uuid,p_client uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 target public.route_plans;
 point_key text;
 client public.clients;
 negotiations jsonb;
 outcomes jsonb;
begin
 select * into client from public.clients where id=p_client;
 if not public.crm_tasks_access_v4(p_client) or coalesce(client.is_archived,false)
   or exists(select 1 from public.users where id=(select auth.uid())
      and coalesce(access_scope,'standard') in ('triovist','payment_executor','service_manager')) then
  raise exception 'TASK_FEEDBACK_FORBIDDEN' using errcode='42501';
 end if;
 target:=crm_private.shelf_route_v6(p_client,p_route);
 point_key:=crm_private.task_shelf_point_v6(p_client,target);
 select coalesce(jsonb_agg(to_jsonb(n) order by n.created_at desc,n.id),'[]'::jsonb) into negotiations from (
  select n.id,n.created_at,n.manager_name as author,left(n.notes,2000) notes
  from public.negotiations n
  where nullif(btrim(n.notes),'') is not null and (n.created_at at time zone 'Europe/Minsk')::date<=target.visit_date
    and (n.client_id=client.id or (n.client_id is null and n.manager_name=client.manager_name
     and public.crm_client_key(n.client_name)=public.crm_client_key(client.name)
     and not exists(select 1 from public.clients other where other.id<>client.id and other.manager_name=client.manager_name
        and public.crm_client_key(other.name)=public.crm_client_key(client.name))))
  order by n.created_at desc,n.id limit 6
 ) n;
 select coalesce(jsonb_agg(to_jsonb(e) order by e.created_at desc,e.id),'[]'::jsonb) into outcomes from (
  select e.id,e.kind,e.created_at,u.name as author,coalesce(u.role,'manager') as author_role,
   case when point_key is not null and r.id is not null then 'point' else 'client' end scope,
   case e.kind
    when 'director_closed' then jsonb_build_object('comment',left(e.payload->>'comment',2000))
    when 'meeting_decision' then jsonb_build_object('comment',left(e.payload->>'decision',2000))
    else jsonb_build_object('fact',left(e.payload->>'fact',2000),'objection',left(e.payload->>'reason',1000),
         'next',left(e.payload->>'next',1000),'next_date',e.payload->>'next_date')
   end details
  from public.tasks t
  join public.crm_task_events_v4 e on e.task_id=t.id
  left join public.crm_task_assignments_v5 a on a.task_id=t.id
  left join public.crm_task_contracts_v4 c on c.task_id=t.id
  left join public.route_plans r on r.id=coalesce(a.route_id,c.route_id)
  left join public.users u on u.id=e.actor_id
  where t.client_id=p_client and e.kind in ('director_closed','meeting_decision','manager_report')
    and (e.created_at at time zone 'Europe/Minsk')::date<=target.visit_date
    and (point_key is null or r.id is null or crm_private.task_shelf_point_v6(p_client,r)=point_key)
  order by e.created_at desc,e.id limit 12
 ) e;
 return jsonb_build_object('negotiations',negotiations,'outcomes',outcomes);
end $$;
revoke all on function public.crm_task_planning_feedback_v1(uuid,uuid) from public,anon;
grant execute on function public.crm_task_planning_feedback_v1(uuid,uuid) to authenticated;

-- Private evidence, visible only to the client owner or their director.
create function crm_private.client_archive_access_v1(p_client uuid,p_director boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.users actor join public.clients c on c.id=p_client
  where actor.id=(select auth.uid())
   and coalesce(actor.access_scope,'standard') not in ('triovist','payment_executor','service_manager')
   and (actor.role='boss' and (actor.region='Все филиалы' or actor.region=c.region or
       (nullif(c.region,'') is null and exists(select from public.users owner where owner.name=c.manager_name
          and owner.role='manager' and owner.region=actor.region)))
    or not p_director and actor.role='manager' and actor.name=c.manager_name)
 )
$$;
revoke all on function crm_private.client_archive_access_v1(uuid,boolean) from public,anon;
grant execute on function crm_private.client_archive_access_v1(uuid,boolean) to authenticated;
create policy crm_exact_negotiations_read_v1 on public.negotiations as restrictive for select to authenticated
 using (client_id is null or crm_private.client_archive_access_v1(client_id,false));
create policy crm_exact_negotiations_edit_v1 on public.negotiations as restrictive for update to authenticated
 using (client_id is null or crm_private.client_archive_access_v1(client_id,false))
 with check (client_id is null or crm_private.client_archive_access_v1(client_id,false));
create policy crm_exact_negotiations_delete_v1 on public.negotiations as restrictive for delete to authenticated
 using (client_id is null or crm_private.client_archive_access_v1(client_id,false));


create table public.crm_client_archive_requests_v1(
 id uuid primary key,
 client_id uuid not null references public.clients(id),
 requested_by uuid not null references public.users(id),
 requested_at timestamptz not null default now(),
 requested_name text not null,
 photo_path text not null unique,
 comment text not null,
 state text not null default 'pending' check(state in ('pending','approved','rejected')),
 reviewed_by uuid references public.users(id),
 reviewed_at timestamptz,
 reviewed_name text,
 review_comment text,
 address_at_request text,
 check ((state='pending')=(reviewed_at is null))
);
create unique index crm_client_archive_pending_v1 on public.crm_client_archive_requests_v1(client_id) where state='pending';
create index crm_client_archive_history_v1 on public.crm_client_archive_requests_v1(client_id,requested_at desc);
alter table public.crm_client_archive_requests_v1 enable row level security;
revoke all on public.crm_client_archive_requests_v1 from public,anon,authenticated;
grant select on public.crm_client_archive_requests_v1 to authenticated;
grant select on public.crm_client_archive_requests_v1 to service_role;
create policy crm_client_archive_read_v1 on public.crm_client_archive_requests_v1 for select to authenticated
 using (crm_private.client_archive_access_v1(client_id,false));

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('client-archive-photos','client-archive-photos',false,12000000,
 array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict(id) do nothing;
-- Existing permissive Storage policies can also match new buckets. Restrict
-- this bucket explicitly while leaving the permissions of other buckets alone.
create policy crm_client_archive_photo_insert_v1 on storage.objects for insert to authenticated
 with check (bucket_id='client-archive-photos');
create policy crm_client_archive_photo_insert_scope_v1 on storage.objects as restrictive for insert to authenticated
 with check (bucket_id<>'client-archive-photos' or (
   case when name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}[.](jpg|png|webp|heic|heif)$'
    and split_part(name,'/',2)=(select auth.uid())::text
    and pg_input_is_valid(split_part(name,'/',1),'uuid')
   then crm_private.client_archive_access_v1(split_part(name,'/',1)::uuid,false) else false end));
create policy crm_client_archive_photo_read_v1 on storage.objects for select to authenticated
 using (bucket_id='client-archive-photos');
create policy crm_client_archive_photo_read_scope_v1 on storage.objects as restrictive for select to authenticated
 using (bucket_id<>'client-archive-photos' or exists(
  select 1 from public.crm_client_archive_requests_v1 request where request.photo_path=objects.name));
create policy crm_client_archive_photo_update_scope_v1 on storage.objects as restrictive for update to authenticated
 using (bucket_id<>'client-archive-photos') with check (bucket_id<>'client-archive-photos');
create policy crm_client_archive_photo_delete_scope_v1 on storage.objects as restrictive for delete to authenticated
 using (bucket_id<>'client-archive-photos');
create policy crm_client_archive_photo_anon_scope_v1 on storage.objects as restrictive for all to anon
 using (bucket_id<>'client-archive-photos') with check (bucket_id<>'client-archive-photos');

create function crm_private.client_archive_fields_guard_v1()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('authenticated','anon') then
  if tg_op='INSERT' then
   if coalesce(new.is_archived,false) or new.archived_at is not null or new.archive_reason is not null then
    raise exception 'CLIENT_ARCHIVE_APPROVAL_REQUIRED' using errcode='42501';
   end if;
  elsif (new.is_archived,new.archived_at,new.archive_reason)
       is distinct from (old.is_archived,old.archived_at,old.archive_reason) then
   raise exception 'CLIENT_ARCHIVE_APPROVAL_REQUIRED' using errcode='42501';
  end if;
 end if;
 return new;
end $$;
revoke all on function crm_private.client_archive_fields_guard_v1() from public,anon,authenticated;
create trigger crm_client_archive_fields_guard_v1 before insert or update of is_archived,archived_at,archive_reason
 on public.clients for each row execute function crm_private.client_archive_fields_guard_v1();

-- Guard historical browser sessions and alternate writers, including name-only
-- route suggestions. Linking somebody else who remains open is independent.
create function crm_private.client_archive_operational_guard_v1()
returns trigger language plpgsql security definer set search_path='' as $$
declare archived boolean; client_ids uuid[];
begin
 if tg_table_name='tasks' then
  if tg_op='UPDATE' and new.client_id is not distinct from old.client_id and
     (not coalesce(old.done,false) and coalesce(old.review_status,'') not in ('stale_review') or
       coalesce(new.done,false) or coalesce(new.review_status,'')='stale_review') then return new; end if;
  client_ids:=array[new.client_id];
 else
  if coalesce(new.removed,false) or coalesce(new.is_network_point,false)
    or coalesce(new.is_office_day,false) or new.network_point_id is not null then return new; end if;
  if tg_op='UPDATE' and coalesce(new.visited,false) and coalesce(old.visited,false) then return new; end if;
  client_ids:=array[new.client_id]||coalesce(new.linked_client_ids,'{}'::uuid[]);
  if new.client_id is null and cardinality(coalesce(new.linked_client_ids,'{}'::uuid[]))=0
     and nullif(btrim(new.client_name),'') is not null then
   select array_agg(c.id) into client_ids from public.clients c where c.manager_name=new.manager_name
     and public.crm_client_key(c.name)=public.crm_client_key(new.client_name);
   if cardinality(coalesce(client_ids,'{}'::uuid[]))<>1 then return new; end if;
  end if;
 end if;
 -- FOR SHARE serializes the operation against approval of an archive request.
 for archived in select coalesce(c.is_archived,false) from public.clients c where c.id=any(client_ids)
       order by c.id for share loop
   if archived then raise exception 'CLIENT_ARCHIVED' using errcode='42501'; end if;
 end loop;
 return new;
end $$;
revoke all on function crm_private.client_archive_operational_guard_v1() from public,anon,authenticated;
create trigger crm_client_archive_operational_guard_v1 before insert or update of client_id,done,review_status
 on public.tasks for each row execute function crm_private.client_archive_operational_guard_v1();
create trigger crm_client_archive_operational_guard_v1 before insert or update of client_id,linked_client_ids,client_name,removed,approved,review_status,visit_date
 on public.route_plans for each row execute function crm_private.client_archive_operational_guard_v1();

create function public.crm_client_archive_list_v1(p_view text)
returns table(client_id uuid,name text,manager_name text,region text,city text,address text,archived_at timestamptz)
language sql stable security definer set search_path='' as $$
 select c.id,c.name,c.manager_name,c.region,c.city,c.address,c.archived_at
 from public.clients c
 where case p_view
  when 'archived' then c.is_archived is true and crm_private.client_archive_access_v1(c.id,false)
  when 'pending' then crm_private.client_archive_access_v1(c.id,true)
    and exists(select 1 from public.crm_client_archive_requests_v1 r where r.client_id=c.id and r.state='pending')
  else false end
 order by case when p_view='archived' then c.archived_at end desc nulls last,c.name,c.id
$$;
revoke all on function public.crm_client_archive_list_v1(text) from public,anon;
grant execute on function public.crm_client_archive_list_v1(text) to authenticated;

create function public.crm_client_archive_submit_v1(p_client uuid,p_request uuid,p_photo_path text,p_comment text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.users;
 client public.clients;
 request public.crm_client_archive_requests_v1;
 comment_text text:=btrim(coalesce(p_comment,''));
begin
 if not crm_private.client_archive_access_v1(p_client,false) then
  raise exception 'CLIENT_ARCHIVE_FORBIDDEN' using errcode='42501';
 end if;
 select * into actor from public.users where id=(select auth.uid());
 select * into client from public.clients where id=p_client for update;
 select * into request from public.crm_client_archive_requests_v1 where id=p_request;
 if found and request.client_id=p_client and request.requested_by=actor.id then return to_jsonb(request); end if;
 if coalesce(client.is_archived,false) or coalesce(client.to_delete,false) then raise exception 'CLIENT_ARCHIVED';end if;
 if exists(select 1 from public.crm_client_archive_requests_v1 where client_id=p_client and state='pending') then
  raise exception 'CLIENT_ARCHIVE_ALREADY_PENDING';
 end if;
 if length(comment_text) not between 5 and 2000 then raise exception 'CLIENT_ARCHIVE_COMMENT_REQUIRED';end if;
 if p_request is null or p_photo_path is null or
    p_photo_path !~ ('^'||p_client::text||'/'||actor.id::text||'/'||p_request::text||'[.](jpg|png|webp|heic|heif)$')
    or not exists(select 1 from storage.objects where bucket_id='client-archive-photos' and name=p_photo_path and owner_id=actor.id::text) then
  raise exception 'CLIENT_ARCHIVE_PHOTO_REQUIRED';
 end if;
 insert into public.crm_client_archive_requests_v1(id,client_id,requested_by,requested_name,photo_path,comment,address_at_request)
 values(p_request,p_client,actor.id,actor.name,p_photo_path,comment_text,client.address) returning * into request;
 return to_jsonb(request);
end $$;
revoke all on function public.crm_client_archive_submit_v1(uuid,uuid,text,text) from public,anon;
grant execute on function public.crm_client_archive_submit_v1(uuid,uuid,text,text) to authenticated;

create function public.crm_client_archive_review_v1(p_request uuid,p_decision text,p_comment text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor public.users;
 client public.clients;
 request public.crm_client_archive_requests_v1;
 route public.route_plans;
 replacement public.clients;
 route_ids uuid[]:='{}';
 task_ids uuid[]:='{}';
 comment_text text:=btrim(coalesce(p_comment,''));
begin
 select * into request from public.crm_client_archive_requests_v1 where id=p_request;
 if not found or not crm_private.client_archive_access_v1(request.client_id,true) then
  raise exception 'CLIENT_ARCHIVE_REVIEW_FORBIDDEN' using errcode='42501';
 end if;
 if p_decision is null or p_decision not in ('approved','rejected') then raise exception 'CLIENT_ARCHIVE_DECISION_INVALID';end if;
 if length(comment_text)>2000 or (p_decision='rejected' and length(comment_text)<5) then
  raise exception 'CLIENT_ARCHIVE_COMMENT_REQUIRED';
 end if;
 if p_decision='approved' then perform pg_advisory_xact_lock(hashtext('crm_tasks_reconcile_v4'));end if;
 select * into client from public.clients where id=request.client_id for update;
 select * into request from public.crm_client_archive_requests_v1 where id=p_request for update;
 if request.state=p_decision then return jsonb_build_object('request',to_jsonb(request),'reused',true);end if;
 if request.state<>'pending' or coalesce(client.is_archived,false) then raise exception 'CLIENT_ARCHIVE_REVIEW_CHANGED';end if;
 select * into actor from public.users where id=(select auth.uid());
 if p_decision='approved' then
  if not exists(select 1 from storage.objects where bucket_id='client-archive-photos' and name=request.photo_path) then
   raise exception 'CLIENT_ARCHIVE_PHOTO_REQUIRED';
  end if;
  if client.address is distinct from request.address_at_request then raise exception 'CLIENT_ARCHIVE_ADDRESS_CHANGED';end if;
  update public.clients set is_archived=true,archived_at=now(),archive_reason=request.comment,client_status='Закрыт'
    where id=client.id;

  for route in select r.* from public.route_plans r
   where not coalesce(r.removed,false) and not coalesce(r.visited,false)
     and r.linked_visit_id is null and r.link_status is distinct from 'verified_visit'
     and not coalesce(r.is_office_day,false) and not coalesce(r.is_network_point,false)
     and r.network_point_id is null
     and (r.client_id=client.id or client.id=any(r.linked_client_ids) or (
       r.client_id is null and coalesce(cardinality(r.linked_client_ids),0)=0 and r.manager_name=client.manager_name
       and public.crm_client_key(r.client_name)=public.crm_client_key(client.name)
       and not exists(select 1 from public.clients c where c.id<>client.id and c.manager_name=client.manager_name
           and public.crm_client_key(c.name)=public.crm_client_key(client.name))))
   order by r.id for update
  loop
   if route.client_id is null or route.client_id=client.id then
    select c.* into replacement from public.clients c
     where c.id=any(route.linked_client_ids) and c.manager_name=route.manager_name
      and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
      and c.client_status in ('Рабочий','Потенциальный')
     order by array_position(route.linked_client_ids,c.id),c.id limit 1;
   else
    select c.* into replacement from public.clients c where c.id=route.client_id and not coalesce(c.is_archived,false);
   end if;
   if replacement.id is null then
    update public.route_plans set removed=true,approved=false,review_status='superseded',
      boss_comment=concat_ws(E'\n',nullif(boss_comment,''),'ТТ закрыта. Карточка клиента перенесена в архив.')
    where id=route.id;
   else
    update public.route_plans set client_id=replacement.id,client_name=replacement.name,
      linked_client_ids=coalesce((
        select array_agg(c.id order by array_position(route.linked_client_ids,c.id)) from public.clients c
        where c.id=any(route.linked_client_ids) and not coalesce(c.is_archived,false)
      ),'{}'::uuid[]),
      linked_client_names=coalesce((
        select array_agg(c.name order by array_position(route.linked_client_ids,c.id)) from public.clients c
        where c.id=any(route.linked_client_ids) and not coalesce(c.is_archived,false)
      ),'{}'::text[])
    where id=route.id;
   end if;
   route_ids:=array_append(route_ids,route.id);
  end loop;

  -- Close open work as cancelled, preserving recorded results and all proof.
  with changed as (
   update public.tasks t set review_status='stale_review',closed_by='Архив клиента',
    review_comment=concat_ws(E'\n',nullif(t.review_comment,''),'ТТ закрыта. Карточка клиента перенесена в архив.')
   where t.client_id=client.id and not coalesce(t.done,false)
     and t.closed_by is distinct from 'Архив клиента'
     and not exists(select 1 from public.crm_task_contracts_v4 c where c.task_id=t.id and c.state='verified')
     and not exists(select 1 from public.crm_task_assignments_v5 a where a.task_id=t.id and a.completed_at is not null)
   returning t.id
  )
  select coalesce(array_agg(id),'{}'::uuid[]) into task_ids from changed;
  update public.crm_task_contracts_v4 set state='cancelled' where task_id=any(task_ids) and state<>'cancelled';
  update public.crm_task_assignments_v5 set cancelled=true where task_id=any(task_ids) and not cancelled;
  insert into public.crm_task_events_v4(task_id,kind,actor_id,payload)
   select t,'client_archived',actor.id,jsonb_build_object('request_id',request.id,'reason',request.comment)
   from unnest(task_ids) as changed(t);
 end if;
 update public.crm_client_archive_requests_v1 set state=p_decision,reviewed_by=actor.id,reviewed_name=actor.name,
  reviewed_at=now(),review_comment=nullif(comment_text,'')
 where id=p_request returning * into request;
 return jsonb_build_object('request',to_jsonb(request),'route_ids',route_ids,'task_ids',task_ids);
end $$;
revoke all on function public.crm_client_archive_review_v1(uuid,text,text) from public,anon;
grant execute on function public.crm_client_archive_review_v1(uuid,text,text) to authenticated;
