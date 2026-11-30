-- Verify an unambiguous route match and keep follow-ups scoped to the same outlet.
create or replace function public.crm_visit_desk_list_v1(p_route uuid default null,p_client uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u public.users; point public.route_plans; result jsonb;
begin
 u:=crm_private.visit_desk_actor_v1();
 if p_route is not null then
  if p_client is null then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
  point:=crm_private.shelf_route_v6(p_client,p_route);
 end if;
 select coalesce(jsonb_agg(to_jsonb(f)-'last_request'-'last_actor'||jsonb_build_object(
  'manager_name',m.name,'client_name',c.name,'address',coalesce(r.address,c.address))
  order by f.updated_at desc, f.id),'[]'::jsonb)
 into result
 from crm_private.visit_followups_v1 f
 join public.users m on m.id=f.manager_id
 join public.clients c on c.id=f.client_id
 left join public.route_plans r on r.id=f.route_id
 where (u.role='boss' or (u.id=f.manager_id and public.crm_tasks_access_v4(f.client_id,m.name)))
   and (p_client is null or p_client=f.client_id)
   and (p_route is null or (
       f.state<>'accepted' and (f.route_id=p_route or
        (r.id is not null and point.visit_date>=f.source_day
        and (r.physical_point_id is not null or nullif(btrim(r.address),'') is not null)
        and (point.physical_point_id is not null or nullif(btrim(point.address),'') is not null)
        and crm_private.task_shelf_point_v6(f.client_id,r)=crm_private.task_shelf_point_v6(p_client,point)))
   ));
 return result;
end $$;

create or replace function public.crm_visit_desk_assign_v1(p_kind text,p_source uuid,p_reason text,p_client uuid,
 p_action text,p_due date,p_revision integer,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare u public.users; v public.visits; r public.route_plans; c public.clients; s public.crm_shelf_scans_v4;
 k public.crm_task_contracts_v4; f crm_private.visit_followups_v1;
 manager text; owner_id uuid; source_day date; matching_routes uuid[];
begin
 u:=crm_private.visit_desk_actor_v1();
 if u.role<>'boss' then raise exception 'VISIT_DESK_FORBIDDEN' using errcode='42501'; end if;
 if p_kind is null or p_source is null or p_reason is null or p_client is null or p_request is null
    or coalesce(length(btrim(p_action)),0) not between 3 and 500
    or p_due is null or p_due<(now() at time zone 'Europe/Minsk')::date
 then raise exception 'VISIT_DESK_FIELDS'; end if;

 case p_kind
 when 'visit' then
  if p_reason not in ('next_contact','visit_quality','off_route') then raise exception 'VISIT_DESK_SCOPE'; end if;
  select * into v from public.visits where id=p_source and client_id=p_client and not coalesce(is_duplicate,false);
  if not found then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
  source_day:=coalesce(v.date,(v.created_at at time zone 'Europe/Minsk')::date);
  manager:=coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id));
  if coalesce(v.route_plan_id,'')~*'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   select * into r from public.route_plans where id=v.route_plan_id::uuid and manager_name=manager and
    not coalesce(removed,false) and (approved or review_status='approved') and
    (client_id=p_client or p_client=any(coalesce(linked_client_ids,'{}'::uuid[])));
  end if;
  if r.id is null then
   select array_agg(x.id) into matching_routes from public.route_plans x
   where x.linked_visit_id::text=v.id::text and x.manager_name=manager
     and not coalesce(x.removed,false) and (x.approved or x.review_status='approved')
     and (x.client_id=p_client or p_client=any(coalesce(x.linked_client_ids,'{}'::uuid[])));
   if cardinality(matching_routes)=1 then
    select * into r from public.route_plans where id=matching_routes[1];
   elsif matching_routes is null and p_reason<>'off_route' then
    select array_agg(x.id) into matching_routes from public.route_plans x
    where x.visit_date=source_day and x.manager_name=manager
      and not coalesce(x.removed,false) and (x.approved or x.review_status='approved')
      and not coalesce(x.is_office_day,false) and not coalesce(x.is_network_point,false) and x.network_point_id is null
      and (x.client_id=p_client or p_client=any(coalesce(x.linked_client_ids,'{}'::uuid[])));
    if cardinality(matching_routes)=1 then select * into r from public.route_plans where id=matching_routes[1]; end if;
   end if;
  end if;
 when 'route' then
  if p_reason<>'missed_route' then raise exception 'VISIT_DESK_SCOPE'; end if;
  r:=crm_private.shelf_route_v6(p_client,p_source);
  if coalesce(r.is_network_point,false) or r.network_point_id is not null
    or r.visit_date>=(now() at time zone 'Europe/Minsk')::date then raise exception 'VISIT_DESK_SCOPE'; end if;
  source_day:=r.visit_date;manager:=r.manager_name;
 when 'task' then
  if p_reason<>'order' then raise exception 'VISIT_DESK_SCOPE'; end if;
  select * into k from public.crm_task_contracts_v4 where task_id=p_source and client_id=p_client
    and state in ('in_progress','partial','check_error','not_achieved');
  if not found then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
  select * into v from public.visits x where x.client_id=p_client and not coalesce(x.is_duplicate,false)
   and exists(select 1 from public.crm_task_events_v4 e
     where e.task_id=p_source and e.kind='visit_sku_results' and e.payload->>'visit_id'=x.id::text
      and exists(select 1 from jsonb_array_elements(e.payload->'items') i where i->>'result'='sent_to_1c'))
   order by x.date desc,x.created_at desc,x.id desc limit 1;
  if not found then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
  source_day:=coalesce(v.date,k.route_day);manager:=k.manager_name;
  select * into r from public.route_plans where id=k.route_id;
 when 'shelf' then
  if p_reason<>'growth' then raise exception 'VISIT_DESK_SCOPE'; end if;
  select * into s from public.crm_shelf_scans_v4 where id=p_source and client_id=p_client
    and exists(select 1 from jsonb_array_elements(items) i
        where i->>'status'='not_in_stock' and coalesce((i->>'reserve_qty')::numeric,0)=0);
  if not found then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
  r:=crm_private.shelf_route_v6(p_client,s.route_id);
  source_day:=r.visit_date;manager:=r.manager_name;
 else raise exception 'VISIT_DESK_SCOPE' using errcode='42501';
 end case;

 select * into c from public.clients where id=p_client and not coalesce(is_archived,false) and not coalesce(to_delete,false);
 if not found or manager is null or not public.crm_tasks_access_v4(p_client,manager) then
  raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
 select id into owner_id from public.users where role='manager' and region='Витебск' and name=manager order by id limit 1;
 if owner_id is null or source_day is null then raise exception 'VISIT_DESK_SCOPE'; end if;
 perform pg_advisory_xact_lock(hashtextextended('visit-desk:'||p_kind||':'||p_source||':'||p_reason,0));
 select * into f from crm_private.visit_followups_v1 where source_kind=p_kind and source_id=p_source and reason=p_reason for update;
 if found then
  if f.last_request=p_request and f.last_actor=u.id then return to_jsonb(f); end if;
  if f.state='accepted' or f.revision is distinct from p_revision then raise exception 'VISIT_DESK_CHANGED'; end if;
  update crm_private.visit_followups_v1 set action=btrim(p_action),due_date=p_due,state='assigned',
   report_outcome=null,report_note=null,report_next=null,report_date=null,reported_at=null,
   revision=revision+1,last_request=p_request,last_actor=u.id,updated_at=now()
  where id=f.id returning * into f;
 else
  if p_revision is not null then raise exception 'VISIT_DESK_CHANGED'; end if;
  insert into crm_private.visit_followups_v1(source_kind,source_id,reason,client_id,manager_id,route_id,visit_id,source_day,
   action,due_date,last_request,last_actor)
  values(p_kind,p_source,p_reason,p_client,owner_id,r.id,v.id,source_day,btrim(p_action),p_due,p_request,u.id)
  returning * into f;
 end if;
 insert into crm_private.visit_followup_events_v1 values(f.id,f.revision,u.id,'assign',
  jsonb_build_object('action',f.action,'due_date',f.due_date),now());
 return to_jsonb(f);
end $$;

create or replace function public.crm_visit_desk_evidence_v1(p_from date,p_to date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare u public.users; result jsonb; from_at timestamptz; through_at timestamptz;
begin
 u:=crm_private.visit_desk_actor_v1();
 if u.role<>'boss' or p_from is null or p_to is null or p_to<p_from or p_to-p_from>45
 then raise exception 'VISIT_DESK_SCOPE' using errcode='42501'; end if;
 from_at:=p_from::timestamp at time zone 'Europe/Minsk';
 through_at:=(p_to+1)::timestamp at time zone 'Europe/Minsk';
 with orders as (
  select distinct on (k.task_id) k.task_id as source_id,k.client_id,k.route_id,k.manager_name,
   v.id as visit_id,v.date as source_day,k.state as contract_state,
   k.progress_pct,k.check_issue,e.payload->'items' as items
  from public.crm_task_events_v4 e
  join public.crm_task_contracts_v4 k on k.task_id=e.task_id
  join public.visits v on v.id::text=e.payload->>'visit_id' and v.client_id=k.client_id
  where e.kind='visit_sku_results' and v.date between p_from and p_to
    and not coalesce(v.is_duplicate,false)
    and v.manager_name=k.manager_name
    and (k.state in ('in_progress','partial','not_achieved','check_error'))
    and exists(select 1 from jsonb_array_elements(e.payload->'items') item where item->>'result'='sent_to_1c')
    and public.crm_tasks_access_v4(k.client_id,k.manager_name)
  order by k.task_id,e.created_at desc,e.id desc
 ), recent_shelf as (
  select s.id as source_id,s.client_id,s.route_id,s.manager_name,s.items,r.visit_date as source_day,s.created_at,
    coalesce(s.physical_point_id::text,
      case when nullif(btrim(r.address),'') is not null then crm_private.task_shelf_point_v6(s.client_id,r) end,
      s.route_id::text) as point_key
  from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id
  where s.created_at>=from_at and s.created_at<through_at and not coalesce(r.removed,false)
     and not coalesce(r.is_network_point,false) and r.network_point_id is null
     and public.crm_tasks_access_v4(s.client_id,s.manager_name)
 ), latest_shelf as (
  select distinct on(s.client_id,s.point_key) s.*
  from recent_shelf s order by s.client_id,s.point_key,s.created_at desc,s.source_id desc
 ), growth as (
  select s.source_id,s.client_id,s.route_id,s.manager_name,s.source_day,
    (select coalesce(jsonb_agg(item),'[]'::jsonb) from (
      select jsonb_build_object('sku',item->>'sku','product',item->>'product') item
      from jsonb_array_elements(s.items) item
      where item->>'status'='not_in_stock' and coalesce((item->>'reserve_qty')::numeric,0)=0
      limit 3
    ) sample) as items
  from latest_shelf s
 )
 select jsonb_build_object(
  'orders',(select coalesce(jsonb_agg(to_jsonb(o)||jsonb_build_object('items',
    (select jsonb_agg(i) from jsonb_array_elements(o.items) i where i->>'result'='sent_to_1c'))),'[]'::jsonb) from orders o),
  'growth',(select coalesce(jsonb_agg(to_jsonb(g)),'[]'::jsonb) from growth g where jsonb_array_length(items)>0))
 into result;
 return result;
end $$;
