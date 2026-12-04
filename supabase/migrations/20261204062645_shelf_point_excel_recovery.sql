-- Keep original observations and attach corrections to the prior scan.
alter table public.crm_shelf_scans_v4
 add column revises_scan_id uuid references public.crm_shelf_scans_v4(id);

-- A verified point reference is stronger than the address on a route edited later.
CREATE OR REPLACE FUNCTION crm_private.task_shelf_latest_scan_v8(p_client uuid, p_route route_plans, p_asof timestamp with time zone DEFAULT now())
 RETURNS crm_shelf_scans_v4
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with point as (
  select crm_private.task_shelf_point_v6(p_client,p_route) scope_key,
   coalesce(p_route.physical_point_id,(crm_private.shelf_point_history_link_v1(p_client,p_route)).point_id) point_id
 )
 select s from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id cross join point p
 where s.created_at<=p_asof
   and (
     (s.physical_point_id is not null and s.physical_point_id=p.point_id)
     or (s.physical_point_id is null and s.client_id=p_client
       and crm_private.task_shelf_point_v6(s.client_id,r)=p.scope_key)
   )
 order by s.created_at desc,s.id desc limit 1
$function$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_context_v6(p_client uuid, p_route uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; history jsonb; previous jsonb; saved jsonb; point_address text; point_city text; point_name text; city_key text;
 linked_history_id uuid; history_shared boolean; legal_history boolean; latest public.crm_shelf_scans_v4; next_due date; shelf_due boolean;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 linked_history_id:=(crm_private.shelf_point_history_link_v1(p_client,r)).history_client_id;
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   return jsonb_build_object('eligible',false);
 end if;
 select p.address,p.city into point_address,point_city
 from public.route_physical_points p where p.id=r.physical_point_id;
 point_name:=public.crm_client_exact_key_v236204(coalesce(nullif(btrim(point_address),''),r.address));
 city_key:=public.crm_client_exact_key_v236204(coalesce(nullif(btrim(point_city),''),r.city));

 -- An address-free 1C account is not proof of shipment to one of several outlets.
 with source as (
   select c.code,public.crm_client_legal_key_v236374(c.name) legal_key,e.entity_id
   from public.clients c left join public.client360_entity_clients_v1 e on e.client_id=c.id
   where c.id=p_client
 ), family as materialized (
   select c.id from source s cross join public.clients c
   left join public.client360_entity_clients_v1 e on e.client_id=c.id
   where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
     and (c.id=p_client or (s.legal_key<>'' and public.crm_client_legal_key_v236374(c.name)=s.legal_key)
       or (nullif(btrim(s.code),'') is not null and c.code=s.code)
       or e.entity_id=s.entity_id)
 ), points as materialized (
   select distinct pc.point_id from family f join public.route_physical_point_clients pc on pc.client_id=f.id
   join public.route_physical_points p on p.id=pc.point_id and coalesce(p.active,true)
 )
 select (select count(*)>1 from points)
   or exists(select from points p where r.physical_point_id is not null and p.point_id<>r.physical_point_id)
   or exists(select from family f where f.id<>p_client and not exists(
      select from public.route_physical_point_clients pc where pc.client_id=f.id and pc.point_id=r.physical_point_id
   )) into history_shared;

 with linked as (
   select p_client as id
   union
   select linked_history_id where linked_history_id is not null
   union
   select member.client_id from public.client360_entity_clients_v1 source
   join public.client360_entity_clients_v1 member using(entity_id)
   join public.route_physical_point_clients pc on pc.client_id=member.client_id and pc.point_id=r.physical_point_id
   where source.client_id=p_client and public.crm_tasks_access_v4(member.client_id,r.manager_name)
 ), shipped as (
   select btrim(p.sku) sku, max(p.month) last_month, bool_or(p.client_id<>p_client) from_legal,
     (array_agg(nullif(btrim(p.product),'') order by p.month desc,p.product) filter (where nullif(btrim(p.product),'') is not null))[1] product
   from linked l join public.purchase_history p on p.client_id=l.id
   where p.month<=r.visit_date and p.qty>0 and nullif(btrim(p.sku),'') is not null
     and (not history_shared or l.id=linked_history_id
       or (point_name<>'' and city_key<>''
         and strpos(' '||public.crm_client_exact_key_v236204(p.client_name)||' ',' '||point_name||' ')>0
         and strpos(' '||public.crm_client_exact_key_v236204(p.client_name)||' ',' '||city_key||' ')>0))
   group by btrim(p.sku)
 )
 select coalesce(jsonb_agg((to_jsonb(s)-'from_legal')||jsonb_build_object(
   'product',coalesce(nullif(btrim(p.product),''),s.product,s.sku),
   'category',nullif(btrim(p.category),''),'subgroup',nullif(btrim(p.subgroup),''))
   order by s.last_month desc,s.sku),'[]'::jsonb),
   coalesce(bool_or(s.from_legal),false)
 into history,legal_history
 from shipped s
 left join crm_private.sales_price_workbook_v1 p on p.sku=s.sku;

 select jsonb_build_object('id',s.id,'items',s.items,'at',s.created_at,'note',s.merchandising_note) into saved
 from public.crm_shelf_scans_v4 s where s.client_id=p_client and s.route_id=p_route
   and (s.physical_point_id is null or s.physical_point_id=r.physical_point_id)
 order by s.created_at desc,s.id desc limit 1;

 if r.physical_point_id is not null then
   select jsonb_build_object('items',s.items,'at',s.created_at) into previous
   from public.crm_shelf_scans_v4 s join public.route_plans past on past.id=s.route_id
   where (s.client_id in(p_client,linked_history_id) and s.physical_point_id=r.physical_point_id
       or (s.client_id=p_client and s.physical_point_id is null and linked_history_id is not null
           and (crm_private.shelf_point_history_link_v1(p_client,past)).point_id=r.physical_point_id))
     and past.visit_date<r.visit_date
     and public.crm_tasks_access_v4(s.client_id,s.manager_name)
   order by past.visit_date desc,s.created_at desc,s.id desc limit 1;
 end if;
 latest:=crm_private.task_shelf_latest_scan_v8(p_client,r);
 next_due:=crm_private.task_shelf_next_due_v8(latest.created_at);
 shelf_due:=next_due is null or next_due<=(now() at time zone 'Europe/Minsk')::date;
 return jsonb_build_object('eligible',true,'history_shared',history_shared,'rotation',case when exists(
   select 1 from public.clients c where c.id=p_client and c.client_status='Рабочий')
   then crm_private.task_outlet_rotation_v7(p_client,r) else '[]'::jsonb end,'excel_enabled',true,'review_scan_id',case when latest.id is not null
   and public.crm_tasks_access_v4(latest.client_id,latest.manager_name) then latest.id end,'shelf_due',shelf_due,'next_due_on',next_due,'last_scan_at',latest.created_at,
  'month_due',shelf_due,'monthly_at',latest.created_at,
  'monthly_items',case when latest.id is not null and public.crm_tasks_access_v4(latest.client_id,latest.manager_name)
                       then latest.items else '[]'::jsonb end,'address',coalesce(nullif(btrim(point_address),''),r.address),'items',history,'legal_history',legal_history,'previous',previous,'saved',saved);
end $function$;

create or replace function crm_private.task_shelf_month_guard_v6()
returns trigger language plpgsql security definer set search_path='' as $$
declare r public.route_plans; existing public.crm_shelf_scans_v4;
begin
 select * into r from public.route_plans where id=new.route_id;
 if not found then return new; end if;
 new.physical_point_id:=coalesce(new.physical_point_id,(crm_private.shelf_point_history_link_v1(new.client_id,r)).point_id);
 r.physical_point_id:=coalesce(r.physical_point_id,new.physical_point_id);
 perform pg_advisory_xact_lock(hashtextextended('shelf-point:'||crm_private.task_shelf_point_v6(new.client_id,r),0));
 if exists(select from public.crm_shelf_scans_v4 s where s.id=new.id and s.client_id=new.client_id and s.route_id=new.route_id) then
  return new;
 end if;
 existing:=crm_private.task_shelf_latest_scan_v8(new.client_id,r,clock_timestamp());
 if new.revises_scan_id is not null then
  if existing.id is distinct from new.revises_scan_id then raise exception 'SHELF_REVIEW_STALE';end if;
 elsif (new.created_at at time zone 'Europe/Minsk')::date<crm_private.task_shelf_next_due_v8(existing.created_at) then
  raise exception 'SHELF_MONTH_DONE';
 end if;
 return new;
end $$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_save_v9(p_client uuid, p_route uuid, p_request uuid, p_items jsonb, p_transcript text DEFAULT ''::text, p_note text DEFAULT ''::text, p_photos jsonb DEFAULT '[]'::jsonb, p_revises uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; item jsonb; resolved_sku text; outcome text; counts text; path text;
 seen text[]:='{}'; saved public.crm_shelf_scans_v4; storage_items jsonb:='[]'; ctx jsonb; product text; catalog jsonb; base public.crm_shelf_scans_v4;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   raise exception 'SHELF_EXCLUDED' using errcode='42501';
 end if;
 if p_request is null or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_photos) is distinct from 'array'
    or p_transcript is null or p_note is null then raise exception 'SHELF_INVALID'; end if;
 if jsonb_array_length(p_items)>3000 or jsonb_array_length(p_photos)>6 or length(p_transcript)>10000
    or length(p_note)>2000 or (jsonb_array_length(p_items)=0 and p_transcript<>'Подтверждаю: наших товаров на полке нет')
 then raise exception 'SHELF_INVALID'; end if;

 -- Validate products against the catalog used by the Excel preview as well as local history.
 select jsonb_object_agg(c.sku,c.product) into catalog
 from public.crm_shelf_price_catalog_v2(p_client,p_route,
   array(select btrim(value->>'sku') from jsonb_array_elements(p_items) where value ? 'sku')) c;

 for item in select value from jsonb_array_elements(p_items) loop
   resolved_sku:=nullif(btrim(item->>'sku'),'');
   outcome:=item->>'status';
   if resolved_sku is null or resolved_sku=any(seen) or outcome is null
      or outcome not in ('in_stock','not_in_stock','previous_special_order','ordered_for_delivery','slow_moving','shipped_reported','not_in_warehouse') then
     raise exception 'SHELF_INVALID';
   end if;
   seen:=array_append(seen,resolved_sku);
   select min(p.product) into product from public.price_list p where p.sku=resolved_sku;
   product:=coalesce(product,catalog->>resolved_sku);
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
 if p_revises is not null then
   select * into base from public.crm_shelf_scans_v4 where id=p_revises;
   if not found or not public.crm_tasks_access_v4(base.client_id,base.manager_name) then
     raise exception 'SHELF_REVIEW_STALE' using errcode='42501';
   end if;
   -- Supplement the same visit by SKU. A new visit starts with its own observations.
   if base.route_id=p_route and base.client_id=p_client and p_transcript<>'Подтверждаю: наших товаров на полке нет' then
     storage_items:=coalesce((
       select jsonb_agg(x.item order by x.ord)
       from jsonb_array_elements(base.items) with ordinality x(item,ord)
       where ((x.item->>'sku')=any(seen)) is not true
     ),'[]'::jsonb)||storage_items;
     if jsonb_array_length(storage_items)>3000 then raise exception 'SHELF_INVALID';end if;
     p_note:=coalesce(nullif(p_note,''),base.merchandising_note,'');
     if p_photos='[]'::jsonb then p_photos:=coalesce(base.photo_paths,'[]'::jsonb);end if;
   end if;
 end if;

 insert into public.crm_shelf_scans_v4(id,client_id,route_id,physical_point_id,created_by,manager_name,transcript,items,merchandising_note,photo_paths,revises_scan_id)
 values(p_request,p_client,p_route,r.physical_point_id,auth.uid(),r.manager_name,p_transcript,storage_items,p_note,p_photos,p_revises)
 on conflict(id) do nothing returning * into saved;
 if not found then
   select * into saved from public.crm_shelf_scans_v4 where id=p_request and client_id=p_client and route_id=p_route
      and created_by=auth.uid() and transcript=p_transcript and items=storage_items
      and merchandising_note=p_note and photo_paths=p_photos and revises_scan_id is not distinct from p_revises;
   if not found then raise exception 'SHELF_REQUEST_CONFLICT'; end if;
 end if;
 return jsonb_build_object('saved',true,'id',saved.id,'review_scan_id',saved.id,'at',saved.created_at,'next_due_on',crm_private.task_shelf_next_due_v8(saved.created_at),'items',saved.items,'note',saved.merchandising_note);
end $function$;
revoke all on function public.crm_shelf_visit_save_v9(uuid,uuid,uuid,jsonb,text,text,jsonb,uuid) from public,anon;
grant execute on function public.crm_shelf_visit_save_v9(uuid,uuid,uuid,jsonb,text,text,jsonb,uuid) to authenticated,service_role;

-- Cached CRM versions can still save normal visits with the same RPC signature.
create or replace function public.crm_shelf_visit_save_v6(p_client uuid,p_route uuid,p_request uuid,p_items jsonb,
 p_transcript text default '',p_note text default '',p_photos jsonb default '[]')
returns jsonb language sql security definer set search_path='' as $$
 select public.crm_shelf_visit_save_v9(p_client,p_route,p_request,p_items,p_transcript,p_note,p_photos,null)
$$;
