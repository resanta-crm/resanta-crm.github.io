-- Exact catalogue lookup for imported shelf counts and shipped SKUs.
create function public.crm_shelf_catalog_v1(p_client uuid,p_route uuid,p_skus text[])
returns table(sku text,product text,subgroup text)
language plpgsql stable security definer set search_path='' as $$
declare r public.route_plans;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if coalesce(r.is_network_point,false) or r.network_point_id is not null or crm_private.shelf_large_client_v6(p_client) then
  raise exception 'SHELF_EXCLUDED' using errcode='42501';
 end if;
 if cardinality(p_skus)>3000 then raise exception 'SHELF_INVALID';end if;
 return query
 select requested.code,coalesce(c.product_name,p.product),coalesce(nullif(btrim(c.subgroup),''),nullif(btrim(p.subgroup),''))
 from (select distinct btrim(x) code from unnest(p_skus) x where length(btrim(x)) between 1 and 80) requested
 left join (select distinct on(a.sku) a.sku,a.product_name,a.subgroup
  from public.crm_promotion_catalog_v236215 a where a.sku=any(p_skus) and a.in_full_catalog is true
  order by a.sku,a.valid_from desc nulls last,a.product_name) c on c.sku=requested.code
 left join lateral (
  select a.product,a.subgroup from public.price_list a where a.sku=requested.code
  order by a.uploaded_at desc nulls last,a.product limit 1
 ) p on true
 where c.product_name is not null or p.product is not null;
end $$;
revoke all on function public.crm_shelf_catalog_v1(uuid,uuid,text[]) from public,anon;
grant execute on function public.crm_shelf_catalog_v1(uuid,uuid,text[]) to authenticated;

-- Historical visit outcomes are read only and scoped to the task, user and visit point.
create function public.crm_visit_sku_history_v1(p_client uuid,p_tasks uuid[],p_date date,p_route uuid default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.route_plans; history jsonb;
begin
 perform crm_private.client_actor_v1();
 if not public.crm_tasks_access_v4(p_client,null) then raise exception 'TASK_CLIENT_SCOPE' using errcode='42501';end if;
 if p_route is not null then r:=crm_private.shelf_route_v6(p_client,p_route);end if;
 if cardinality(p_tasks)>50 or p_date is null then return '[]';end if;
 with matches as (
  select e.task_id,v.date as visit_date,e.payload->'items' as items,
    v.date=p_date and coalesce(v.route_plan_id,'')=coalesce(p_route::text,'') as same_visit,
    row_number() over(partition by e.task_id order by v.date desc,e.created_at desc,e.id desc) rn
  from public.crm_task_events_v4 e
  join public.tasks t on t.id=e.task_id
  join public.visits v on v.id=(e.payload->>'visit_id')::uuid
  left join public.route_plans past on past.id::text=v.route_plan_id
  where e.task_id=any(p_tasks) and e.kind='visit_sku_results' and t.client_id=p_client and v.client_id=p_client
    and public.crm_tasks_access_v4(p_client,t.manager_name)
    and public.crm_tasks_access_v4(p_client,v.manager_name)
    and not coalesce(v.is_duplicate,false) and v.date<=p_date
    and (p_route is null or v.route_plan_id=p_route::text
         or r.physical_point_id is not null and r.physical_point_id=past.physical_point_id
         or r.physical_point_id is null and r.address is not null and r.address=past.address)
 )
 select coalesce(jsonb_agg(to_jsonb(m)-'rn' order by m.visit_date desc,m.rn),'[]') into history
 from matches m where m.rn<=5;
 return history;
end $$;
revoke all on function public.crm_visit_sku_history_v1(uuid,uuid[],date,uuid) from public,anon;
grant execute on function public.crm_visit_sku_history_v1(uuid,uuid[],date,uuid) to authenticated;

-- Closure is tied to the reviewed revision and to evidence from an actually published fix.
create table crm_private.support_verified_fixes_v2(
 ticket_id uuid not null references public.crm_support_tickets_v1(id),
 revision int not null, release_sha text not null check(release_sha ~ '^[a-f0-9]{40}$'),
 evidence text not null check(length(btrim(evidence)) between 20 and 1800),
 primary key(ticket_id,revision)
);
alter table crm_private.support_verified_fixes_v2 enable row level security;
revoke all on table crm_private.support_verified_fixes_v2 from public,anon,authenticated;
create function public.crm_support_record_verified_fix_v2(p_number bigint,p_revision int,p_release text,p_evidence text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 insert into crm_private.support_verified_fixes_v2(ticket_id,revision,release_sha,evidence)
 select id,revision,p_release,p_evidence from public.crm_support_tickets_v1
 where number=p_number and revision=p_revision and analyzed_revision=revision
   and status in('awaiting_approval','approved','in_progress','resolved')
 on conflict(ticket_id,revision) do nothing;
 return found;
end $$;
revoke all on function public.crm_support_record_verified_fix_v2(bigint,int,text,text) from public,anon,authenticated;
grant execute on function public.crm_support_record_verified_fix_v2(bigint,int,text,text) to service_role;
create function public.crm_support_close_verified_v2()
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 with closed as (
   update public.crm_support_tickets_v1 t set status='closed',updated_at=now()
   from crm_private.support_verified_fixes_v2 f
   where f.ticket_id=t.id and f.revision=t.revision and t.analyzed_revision=t.revision
     and t.status in('awaiting_approval','approved','in_progress','resolved')
   returning t.id,t.revision,f.evidence,f.release_sha
 ), plans as (
   update public.crm_support_plans_v1 p set state='superseded'
   from closed c where p.ticket_id=c.id and p.revision=c.revision and p.state='pending'
 )
 insert into public.crm_support_events_v1(ticket_id,kind,body)
 select id,'verified_fix_closed',evidence||E'\nВерсия: '||left(release_sha,12) from closed;
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function public.crm_support_close_verified_v2() from public,anon,authenticated;
grant execute on function public.crm_support_close_verified_v2() to service_role;
select cron.schedule('crm-support-triage-3h-v1','*/30 5-16 * * *',
 $$select public.crm_support_close_verified_v2(); select public.crm_support_dispatch_v1('triage',false)$$);

alter table public.crm_shelf_scans_v4 drop constraint crm_shelf_scans_v4_items_check;
alter table public.crm_shelf_scans_v4 add constraint crm_shelf_scans_v4_items_check CHECK (((jsonb_typeof(items) = 'array'::text) AND ((jsonb_array_length(items) >= 0) AND (jsonb_array_length(items) <= 3000)) AND ((jsonb_array_length(items) > 0) OR (transcript = 'Подтверждаю: наших товаров на полке нет'::text)))) not valid;
CREATE OR REPLACE FUNCTION public.crm_shelf_visit_save_v6(p_client uuid, p_route uuid, p_request uuid, p_items jsonb, p_transcript text DEFAULT ''::text, p_note text DEFAULT ''::text, p_photos jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; item jsonb; resolved_sku text; outcome text; counts text; path text;
 seen text[]:='{}'; saved public.crm_shelf_scans_v4; storage_items jsonb:='[]'; ctx jsonb; product text; linked_history_id uuid;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 linked_history_id:=(crm_private.shelf_point_history_link_v1(p_client,r)).history_client_id;
 if (linked_history_id is not null and crm_private.shelf_large_client_v6(linked_history_id))
    or coalesce(r.is_network_point,false) or r.network_point_id is not null or crm_private.shelf_large_client_v6(p_client) then
   raise exception 'SHELF_EXCLUDED' using errcode='42501';
 end if;
 if p_request is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_photos) is distinct from 'array'
    or p_transcript is null or p_note is null then raise exception 'SHELF_INVALID'; end if;
 if jsonb_array_length(p_items)>3000 or jsonb_array_length(p_photos)>6 or length(p_transcript)>10000
    or length(p_note)>2000 or (jsonb_array_length(p_items)=0 and p_transcript<>'Подтверждаю: наших товаров на полке нет')
 then raise exception 'SHELF_INVALID'; end if;

 for item in select value from jsonb_array_elements(p_items) loop
   resolved_sku:=nullif(btrim(item->>'sku'),'');
   outcome:=item->>'status';
   if resolved_sku is null or resolved_sku=any(seen) or outcome is null
      or outcome not in ('in_stock','not_in_stock','previous_special_order','ordered_for_delivery','slow_moving','shipped_reported','not_in_warehouse') then
     raise exception 'SHELF_INVALID';
   end if;
   seen:=array_append(seen,resolved_sku);
   select min(p.product) into product from public.price_list p where p.sku=resolved_sku;
   if product is null then
     ctx:=coalesce(ctx,public.crm_shelf_visit_context_v6(p_client,p_route));
     select x->>'product' into product from jsonb_array_elements(ctx->'items') x where x->>'sku'=resolved_sku;
     if not found then raise exception 'SHELF_UNKNOWN_SKU'; end if;
   end if;
   for counts in select val from (values (item->>'shelf_qty'),(item->>'reserve_qty')) v(val) where val is not null loop
     if counts !~ '^[0-9]{1,6}$' or counts::numeric>100000 then raise exception 'SHELF_QUANTITY'; end if;
   end loop;
   if (outcome='in_stock' and (item->>'shelf_qty')::numeric<=0)
      or (outcome='not_in_stock' and (item->>'shelf_qty')::numeric is distinct from 0) then
     raise exception 'SHELF_QUANTITY';
   end if;
   storage_items:=storage_items||jsonb_build_array(jsonb_build_object('sku',resolved_sku,'product',coalesce(product,resolved_sku),
     'status',outcome,'shelf_qty',(item->>'shelf_qty')::numeric,'reserve_qty',(item->>'reserve_qty')::numeric));
 end loop;

 for path in select jsonb_array_elements_text(p_photos) loop
   if not starts_with(path,auth.uid()::text||'/'||p_client::text||'/') or not exists(
      select 1 from storage.objects where bucket_id='crm-shelf-v4' and name=path
   ) then raise exception 'SHELF_PHOTO_SCOPE'; end if;
 end loop;
 insert into public.crm_shelf_scans_v4(id,client_id,route_id,physical_point_id,created_by,manager_name,transcript,items,merchandising_note,photo_paths)
 values(p_request,p_client,p_route,r.physical_point_id,auth.uid(),r.manager_name,p_transcript,storage_items,p_note,p_photos)
 on conflict(id) do nothing returning * into saved;
 if not found then
   select * into saved from public.crm_shelf_scans_v4 where id=p_request and client_id=p_client and route_id=p_route
      and created_by=auth.uid() and transcript=p_transcript and items=storage_items
      and merchandising_note=p_note and photo_paths=p_photos;
   if not found then raise exception 'SHELF_REQUEST_CONFLICT'; end if;
 end if;
 return jsonb_build_object('saved',true,'id',saved.id,'at',saved.created_at,'items',saved.items,'note',saved.merchandising_note);
end $function$;
