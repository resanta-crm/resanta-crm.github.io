-- A trading point's address is not the branch that owns the client.
-- Match the existing client registry's branch assignment, including archived
-- clients whose cards no longer appear in its active scope.
create or replace function crm_private.client_archive_access_v1(p_client uuid,p_director boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(
  select 1 from public.users actor join public.clients c on c.id=p_client
  where actor.id=(select auth.uid())
    and coalesce(actor.access_scope,'standard') not in ('triovist','payment_executor','service_manager')
    and (
     actor.role='boss' and (actor.region='Все филиалы' or
      exists (select 1 from public.crm_client_branch_links_v1 link
       join public.crm_client_branch_users_v1 membership using(branch_id)
       where link.client_id=c.id and membership.user_id=actor.id)
      or not exists (select 1 from public.crm_client_branch_links_v1 link where link.client_id=c.id)
      and (
       exists (select 1 from public.users owner
        join public.crm_client_branch_users_v1 owner_branch on owner_branch.user_id=owner.id
        join public.crm_client_branch_users_v1 boss_branch on boss_branch.branch_id=owner_branch.branch_id
        where owner.role='manager' and owner.name=c.manager_name and boss_branch.user_id=actor.id)
       or actor.region=c.region and not exists (
        select 1 from public.users owner where owner.role='manager' and owner.name=c.manager_name)))
     or not p_director and actor.role='manager' and actor.name=c.manager_name
      and (not exists (select 1 from public.crm_client_branch_links_v1 link where link.client_id=c.id)
       or exists (select 1 from public.crm_client_branch_links_v1 link
        join public.crm_client_branch_users_v1 membership using(branch_id)
        where link.client_id=c.id and membership.user_id=actor.id))
    )
 )
$$;

create or replace function crm_private.crm_scope_negotiation_v1()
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
    or not crm_private.client_archive_access_v1(new.client_id,false) then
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
