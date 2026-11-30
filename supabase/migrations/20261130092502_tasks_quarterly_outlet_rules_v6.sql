-- Shared rules for the normal route approval flow, catalogue lookup and shelf counting.
create function crm_private.task_group_key_v6(p_sku text,p_subgroup text)
returns text language sql immutable set search_path='' as $$
 select case when nullif(btrim(p_subgroup),'') is not null and lower(btrim(p_subgroup)) not in ('прочее','без группы','без подгруппы')
 then 'group:'||lower(regexp_replace(btrim(p_subgroup),'[[:space:]]+',' ','g'))
 when p_sku ~ '^[0-9]+/[0-9]+/' then 'prefix:'||split_part(p_sku,'/',1)||'/'||split_part(p_sku,'/',2)
 else 'sku:'||p_sku end
$$;
revoke all on function crm_private.task_group_key_v6(text,text) from public,anon,authenticated;

create function crm_private.task_product_season_v6(p_product text,p_category text,p_subgroup text)
returns text language sql immutable set search_path='' as $$
 select case
  when p_product ~* '(теплов.{0,45}(пушк|завес)|тепловентилятор|конвектор|масляный радиатор|обогреватель|снегоубор)' then 'winter'
  when concat_ws(' ',p_product,p_category,p_subgroup) ~* '(триммер|газонокос|мойка|культиватор|мотоблок|дождевател|поливоч|садов.{0,18}(техник|оборудован)|насос)'
       and p_product !~* 'циркуляцион' then 'summer'
  else 'all' end
$$;
revoke all on function crm_private.task_product_season_v6(text,text,text) from public,anon,authenticated;

create function crm_private.task_shelf_point_v6(p_client uuid,p_route public.route_plans)
returns text language sql stable set search_path='' as $$
 select coalesce(
  (coalesce(p_route.physical_point_id,(crm_private.shelf_point_history_link_v1(p_client,p_route)).point_id))::text,
  p_client::text||':address:'||regexp_replace(lower(coalesce(p_route.city,'')||' '||coalesce(p_route.address,'')),'[^[:alnum:]]+','','g')
 )
$$;
revoke all on function crm_private.task_shelf_point_v6(uuid,public.route_plans) from public,anon,authenticated;

create function crm_private.task_monthly_scan_v6(p_client uuid,p_route public.route_plans)
returns public.crm_shelf_scans_v4 language sql stable set search_path='' as $$
 select s from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id
 where r.visit_date>=date_trunc('month',p_route.visit_date)::date
   and r.visit_date<(date_trunc('month',p_route.visit_date)+interval '1 month')::date
   and (s.client_id=p_client or (p_route.physical_point_id is not null and s.physical_point_id=p_route.physical_point_id))
   and crm_private.task_shelf_point_v6(s.client_id,r)=crm_private.task_shelf_point_v6(p_client,p_route)
 order by s.created_at desc,s.id desc limit 1
$$;
revoke all on function crm_private.task_monthly_scan_v6(uuid,public.route_plans) from public,anon,authenticated;

create function crm_private.task_outlet_on_shelf_v6(p_client uuid,p_route public.route_plans)
returns text[] language sql stable set search_path='' as $$
 with last_scan as (
  select s.items from public.crm_shelf_scans_v4 s join public.route_plans r on r.id=s.route_id
  where r.visit_date<=p_route.visit_date
    and r.visit_date>=date_trunc('month',p_route.visit_date)::date - interval '1 month'
    and (s.client_id=p_client or (p_route.physical_point_id is not null and s.physical_point_id=p_route.physical_point_id))
    and crm_private.task_shelf_point_v6(s.client_id,r)=crm_private.task_shelf_point_v6(p_client,p_route)
  order by r.visit_date desc,s.created_at desc,s.id desc limit 1
 )
 select coalesce(array_agg(distinct item->>'sku'),'{}'::text[])
 from last_scan,jsonb_array_elements(last_scan.items) item
 where item->>'status'='in_stock' or coalesce(nullif(item->>'shelf_qty','')::numeric,0)>0
    or coalesce(nullif(item->>'reserve_qty','')::numeric,0)>0
$$;
revoke all on function crm_private.task_outlet_on_shelf_v6(uuid,public.route_plans) from public,anon,authenticated;

create function crm_private.task_outlet_purchase_v6(p_client uuid,p_route public.route_plans)
returns table(sku text,shipped numeric,returned numeric,kept_pct numeric,eligible boolean)
language sql stable set search_path='' as $$
 with bounds as (
  select least(p_route.visit_date,(now() at time zone 'Europe/Minsk')::date) as last_day,
         date_trunc('month',least(p_route.visit_date,(now() at time zone 'Europe/Minsk')::date))::date as last_month,
         (date_trunc('month',least(p_route.visit_date,(now() at time zone 'Europe/Minsk')::date))-interval '5 months')::date as first_month,
         (crm_private.shelf_point_history_link_v1(p_client,p_route)).history_client_id linked
 ), monthly as (
  select h.sku,h.month as month_key,
    sum(greatest(0,h.qty)) pos,sum(greatest(0,-h.qty)) neg
  from public.purchase_history h cross join bounds b
  where h.client_id in(p_client,b.linked) and h.month<=b.last_month and nullif(h.sku,'') is not null
  group by h.sku,h.month
 ), daily_runs as (
  select distinct on(r.report_day) r.id,r.report_day
  from public.crm_daily_sales_runs_v4 r cross join bounds b
  where r.branch='Витебск' and r.report_day between b.first_month and b.last_day
  order by r.report_day,r.source_message_at desc,r.received_at desc,r.id desc
 ), daily as (
  -- A consolidated legal key cannot prove which store performed a return.
  select r.sku,date_trunc('month',d.report_day)::date as month_key,
     sum(greatest(0,r.qty)) pos,sum(greatest(0,-r.qty)) neg
  from daily_runs d join public.crm_daily_sales_rows_v4 r on r.run_id=d.id
  cross join bounds b
  where r.legal_key in('client:'||p_client,'client:'||b.linked)
    and nullif(r.sku,'') is not null
  group by r.sku,date_trunc('month',d.report_day)::date
 ), combined as (
  -- Use daily returns to recover the gross quantity if the monthly report
  -- supplied a net value. Keep monthly net and avoid double counting.
  select coalesce(m.sku,d.sku) sku,coalesce(m.month_key,d.month_key) as month_key,
   case when m.sku is null then d.pos
        else greatest(m.pos,m.pos-m.neg+coalesce(d.neg,0)) end pos,
   greatest(coalesce(m.neg,0),coalesce(d.neg,0)) neg
  from monthly m full join daily d using(sku,month_key)
 ), hist as (
  select x.sku,
   coalesce(sum(x.pos) filter(where x.month_key>=b.first_month),0) pos,
   coalesce(sum(x.neg) filter(where x.month_key>=b.first_month),0) neg,
   max(x.month_key) filter(where x.pos>0) last_positive
  from combined x cross join bounds b group by x.sku
 )
 select h.sku,h.pos,h.neg,case when h.pos>0 then round(greatest(0,h.pos-h.neg)*100/h.pos,2) end,
        (h.last_positive is null or h.last_positive>=b.first_month) and (h.neg=0 or h.pos>2*h.neg)
 from hist h cross join bounds b
$$;
revoke all on function crm_private.task_outlet_purchase_v6(uuid,public.route_plans) from public,anon,authenticated;

create function public.crm_task_outlet_rules_v6(p_route uuid,p_client uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare r public.route_plans; c public.clients; clearance jsonb;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if r.is_network_point or r.network_point_id is not null then raise exception 'TASK_ROUTE_REQUIRED'; end if;
 select * into c from public.clients where id=p_client;
 if c.client_status='Потенциальный' then
  select coalesce(jsonb_agg(to_jsonb(x) order by x.sku),'[]'::jsonb) into clearance
  from (select m.article sku,min(m.nomenclature) product,min(p.category) category,min(p.subgroup) subgroup
        from public.markdown_items m left join public.price_list p on p.sku=m.article
        where m.status='active' and m.is_active and m.review_status='priced' and m.final_price>0 and m.quantity>0
          and nullif(m.article,'') is not null group by m.article) x;
 end if;
 return jsonb_build_object('on_shelf',crm_private.task_outlet_on_shelf_v6(p_client,r),
  'history',case when c.client_status='Рабочий' then
    (select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) from crm_private.task_outlet_purchase_v6(p_client,r) x) else '[]'::jsonb end,
  'markdown',coalesce(clearance,'[]'::jsonb));
end $$;
revoke all on function public.crm_task_outlet_rules_v6(uuid,uuid) from public,anon;
grant execute on function public.crm_task_outlet_rules_v6(uuid,uuid) to authenticated;

create function crm_private.task_target_matches_v6(p_item jsonb)
returns text[] language sql immutable set search_path='' as $$
 select case when jsonb_typeof(p_item->'match_skus')='array' then
  array(select jsonb_array_elements_text(p_item->'match_skus')) else array[p_item->>'sku'] end
$$;
revoke all on function crm_private.task_target_matches_v6(jsonb) from public,anon,authenticated;

create function crm_private.task_target_quantity_v6(p_legal text,p_item jsonb,p_day date,p_asof timestamptz default null)
returns numeric language sql stable set search_path='' as $$
 select coalesce(sum(r.qty),0)
 from public.crm_daily_sales_rows_v4 r
 where r.run_id=(select s.id from public.crm_daily_sales_runs_v4 s where s.branch='Витебск' and s.report_day=p_day
   and (p_asof is null or s.source_message_at<=p_asof)
   order by s.source_message_at desc,s.received_at desc,s.id desc limit 1)
 and r.legal_key=p_legal and r.sku=any(crm_private.task_target_matches_v6(p_item))
$$;
revoke all on function crm_private.task_target_quantity_v6(text,jsonb,date,timestamptz) from public,anon,authenticated;

create function crm_private.task_group_targets_v6(p_items jsonb)
returns jsonb language sql stable set search_path='' as $$
 with catalog as materialized (
  select p.sku,min(p.product) product,min(p.subgroup) subgroup
  from public.price_list p group by p.sku having count(distinct p.product)=1
 ), families as materialized (
  select c.*,crm_private.task_group_key_v6(c.sku,c.subgroup) group_key
  from catalog c
  where not(c.product ~* 'свароч' and (c.product ~* 'инвертор' or c.product ~* '(^|[^а-я])саи([^а-я]|$)'))
 ), targets as (
  select f.group_key,min(f.sku) sku,
    coalesce((array_agg(nullif(btrim(f.subgroup),'') order by f.sku) filter(where nullif(btrim(f.subgroup),'') is not null))[1],
             min(f.product)) product,
    sum((i->>'qty')::numeric) qty,
    array_agg(distinct f.sku order by f.sku) planned_skus
  from jsonb_array_elements(p_items) i join families f on f.sku=i->>'sku'
  group by f.group_key
 )
 select coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('match_skus',
   array(select m.sku from families m where m.group_key=t.group_key order by m.sku)) order by t.sku),'[]'::jsonb)
 from targets t
$$;
revoke all on function crm_private.task_group_targets_v6(jsonb) from public,anon,authenticated;

create function crm_private.task_shelf_plan_month_v6(p_route public.route_plans,p_client uuid,p_task uuid)
returns void language plpgsql security invoker set search_path='' as $$
declare scope_key text; saved public.crm_shelf_scans_v4;
begin
 if p_route.id is null or coalesce(p_route.removed,false) or p_route.is_network_point or p_route.network_point_id is not null then return; end if;
 scope_key:=crm_private.task_shelf_point_v6(p_client,p_route);
 perform pg_advisory_xact_lock(hashtextextended('shelf-month:'||scope_key||':'||to_char(p_route.visit_date,'YYYY-MM'),0));
 if exists (
   select 1 from public.crm_shelf_plans_v4 s join public.route_plans r on s.route_id=r.id
   where s.route_day>=date_trunc('month',p_route.visit_date)::date
     and s.route_day<(date_trunc('month',p_route.visit_date)+interval '1 month')::date
     and not coalesce(r.removed,false)
     and (s.client_id=p_client or (p_route.physical_point_id is not null and r.physical_point_id=p_route.physical_point_id))
     and crm_private.task_shelf_point_v6(s.client_id,r)=scope_key
 ) then return; end if;
 saved:=crm_private.task_monthly_scan_v6(p_client,p_route);
 insert into public.crm_shelf_plans_v4(route_id,client_id,task_id,manager_name,route_day,scan_id)
 values(p_route.id,p_client,p_task,p_route.manager_name,p_route.visit_date,saved.id)
 on conflict(route_id,client_id) do nothing;
end $$;
revoke all on function crm_private.task_shelf_plan_month_v6(public.route_plans,uuid,uuid) from public,anon,authenticated;


CREATE OR REPLACE FUNCTION public.crm_task_create_v5(p_route uuid, p_client uuid, p_items jsonb, p_title text, p_basis text, p_expected text, p_stage text DEFAULT 'shipment'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u public.users;r public.route_plans;c public.clients;t public.tasks;item jsonb;
 targets jsonb:='[]';qty numeric;product text;available numeric;latest date;control_day date;enrolled jsonb; item_season text; is_winter boolean; shelf_skus text[]; excluded_skus text[]; quarter_year text;
begin
 select * into u from public.users where id=(select auth.uid());
 if not found or u.role<>'boss' or u.region not in('Витебск','Все филиалы') then raise exception 'TASK_CREATE_FORBIDDEN' using errcode='42501';end if;
 select * into r from public.route_plans where id=p_route and not coalesce(removed,false) and (approved or review_status='approved');
 if not found or coalesce(r.is_network_point,false) or r.network_point_id is not null then raise exception 'TASK_ROUTE_REQUIRED';end if;
 if p_client is null or not coalesce(p_client=r.client_id or p_client=any(coalesce(r.linked_client_ids,'{}'::uuid[])),false) then raise exception 'TASK_ROUTE_MISMATCH';end if;
 select * into c from public.clients where id=p_client;
 if not found or not public.crm_tasks_access_v4(c.id,r.manager_name) or c.manager_name<>r.manager_name then raise exception 'TASK_CLIENT_SCOPE';end if;
 if c.client_status is null or c.client_status not in('Рабочий','Потенциальный') then raise exception 'TASK_CLIENT_STATUS';end if;
 if coalesce(length(btrim(p_title)),0) not between 3 and 160 or coalesce(length(btrim(p_expected)),0) not between 5 and 1000 or coalesce(length(btrim(p_basis)),0) not between 3 and 2000 then raise exception 'TASK_PLAN_REQUIRED';end if;
 if p_stage is null or (c.client_status='Рабочий' and p_stage<>'shipment') or (c.client_status='Потенциальный' and p_stage not in('profile','proposal','decision')) then raise exception 'TASK_STAGE_INVALID';end if;
 is_winter:=extract(month from r.visit_date) in(10,11,12,1,2,3);
 control_day:=date_trunc('week',r.visit_date)::date+4;
 if control_day<(now()at time zone'Europe/Minsk')::date then raise exception 'TASK_WEEK_IN_PAST';end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>10 then raise exception 'TASK_TARGETS_INVALID';end if;
 if c.client_status='Рабочий' then
  if jsonb_array_length(p_items)=0 then raise exception 'TASK_SKU_TARGETS_REQUIRED';end if;
  select max(report_date)into latest from public.stock_balances where warehouse='Витебск';
  if latest is null or latest<(now()at time zone'Europe/Minsk')::date-1 or latest>(now()at time zone'Europe/Minsk')::date then raise exception 'TASK_STOCK_STALE';end if;
  shelf_skus:=crm_private.task_outlet_on_shelf_v6(c.id,r);
  select coalesce(array_agg(sku),'{}'::text[]) into excluded_skus from crm_private.task_outlet_purchase_v6(c.id,r) where not eligible;
  select string_agg(q::text||' кв. '||(extract(year from r.visit_date)::int-
      case when q>extract(quarter from r.visit_date) or
        (q=extract(quarter from r.visit_date) and r.visit_date-date_trunc('quarter',r.visit_date)::date<45)
        then 1 else 0 end)::text,', ' order by q)
  into quarter_year from generate_series(1,4) q;
  if not starts_with(p_basis,'Маст-лист · ') then p_basis:=left('Маст-лист · '||quarter_year||'. '||p_basis,2000); end if;
  for item in select value from jsonb_array_elements(p_items) loop
   qty:=(item->>'qty')::numeric;
   select min(p.product) into product from public.price_list p where p.sku=item->>'sku' having count(distinct p.product)=1;
   if product ~* 'свароч' and (product ~* 'инвертор' or product ~* '(^|[^а-я])саи([^а-я]|$)') then raise exception 'TASK_FIELD_INVERTER_FORBIDDEN';end if;
   if product is null or qty is null or qty<=0 or qty>100000 or exists(select 1 from jsonb_array_elements(targets)x where x->>'sku'=item->>'sku') then raise exception 'TASK_TARGETS_INVALID';end if;
   if (item->>'sku')=any(shelf_skus) then raise exception 'TASK_SKU_ALREADY_ON_SHELF: %',item->>'sku'; end if;
   if (item->>'sku')=any(excluded_skus) then raise exception 'TASK_SKU_HISTORY_EXCLUDED: %',item->>'sku'; end if;
   select crm_private.task_product_season_v6(min(p.product),min(p.category),min(p.subgroup)) into item_season from public.price_list p where p.sku=item->>'sku';
   if (not is_winter and item_season='winter') or
      (is_winter and item_season='summer' and p_basis !~ 'Основание сезонного исключения руководителя: .{8,}')
   then raise exception 'TASK_SEASON_REASON_REQUIRED'; end if;
   select coalesce(sum(s.qty_avail),0)into available from public.stock_balances s where s.warehouse='Витебск' and s.report_date=latest and s.sku=item->>'sku';
   if available<qty then raise exception 'TASK_INSUFFICIENT_STOCK: %',item->>'sku';end if;
   targets:=targets||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',product,'qty',qty));
  end loop;
 elsif position('Презентовать компанию. Рассказать о новинках и действующих акциях по ассортименту клиента. Предложить товары из уценки. При готовности клиента согласовать заключение договора.' in p_expected)=0 then
  p_expected:=left(p_expected,700)||' Презентовать компанию. Рассказать о новинках и действующих акциях по ассортименту клиента. Предложить товары из уценки. При готовности клиента согласовать заключение договора.';
 end if;
 insert into public.tasks(client_id,manager_name,manager_id,text,title,due_date,done,auto_generated,review_status,reviewed_at,reviewed_by,source,ai_stock_items,expected_result,criteria,basis)
 values(c.id,r.manager_name,(select id from public.users where name=r.manager_name and role='manager' and region='Витебск' limit 1),
  p_expected,
  p_title,
  control_day,false,false,'approved',now(),u.name,'must_list',targets,
  p_expected,
  case when c.client_status='Рабочий' then 'Автоматическая сверка товарных групп и количеств с дневными реализациями 1С' else 'Результат переговоров и следующий шаг · регламент визита' end,
  p_basis)returning * into t;
 if c.client_status='Рабочий' then enrolled:=public.crm_task_enroll_v4(t.id,r.id);end if;
 insert into public.crm_task_assignments_v5(task_id,route_id,client_id,manager_name,week_start,route_day,kind,stage) values(t.id,r.id,c.id,r.manager_name,date_trunc('week',r.visit_date)::date,r.visit_date,case when c.client_status='Рабочий' then 'work' else 'potential' end,p_stage);
 perform crm_private.task_shelf_plan_month_v6(r,c.id,t.id);
 return jsonb_build_object('task',to_jsonb(t),'verification',enrolled);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_task_enroll_v4(p_task uuid, p_route uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare t public.tasks; c public.clients; u public.users; r public.route_plans; item jsonb; target jsonb:='[]';
 base jsonb:='{}'; ready boolean; legal text; day date; control timestamptz; start_day date;
begin
 select * into u from public.users where id=(select auth.uid());
 if not found or u.role<>'boss' or u.region not in('Витебск','Все филиалы') then raise exception 'TASK_APPROVAL_FORBIDDEN' using errcode='42501';end if;
 select * into t from public.tasks where id=p_task for update;
 if not found or t.done or t.review_status<>'approved' then raise exception 'TASK_NOT_APPROVED';end if;
 select * into c from public.clients where id=t.client_id;
 if not public.crm_tasks_access_v4(c.id,t.manager_name) or c.client_status<>'Рабочий' or t.source<>'must_list' then raise exception 'TASK_SCOPE';end if;
 if exists(select 1 from public.crm_task_contracts_v4 where task_id=t.id) then return jsonb_build_object('already_enrolled',true);end if;
 day:=coalesce(t.due_date,(now() at time zone 'Europe/Minsk')::date);
 if p_route is not null then
  select * into r from public.route_plans where id=p_route and manager_name=t.manager_name and not coalesce(removed,false)
   and (client_id=c.id or c.id=any(linked_client_ids)) and (approved or review_status='approved');
  if not found then raise exception 'TASK_ROUTE_MISMATCH';end if;
  day:=r.visit_date;
 end if;
 start_day:=date_trunc('week',day)::date;
 control:=((start_day+4)::text||' 15:00:00')::timestamp at time zone 'Europe/Minsk';
 if control<=now() then raise exception 'TASK_CONTROL_IN_PAST';end if;
 legal:=public.crm_tasks_legal_key_v4(c.id);
 if jsonb_typeof(t.ai_stock_items)<>'array' or jsonb_array_length(t.ai_stock_items) not between 1 and 10 then raise exception 'TASK_SKU_TARGETS_REQUIRED';end if;
 for item in select value from jsonb_array_elements(t.ai_stock_items) loop
  if (item->>'sku') !~ '^\d{1,8}(/\d{1,8}){1,6}$' or coalesce((item->>'qty')::numeric,0)<=0
    or exists(select 1 from jsonb_array_elements(target) x where x->>'sku'=item->>'sku') then raise exception 'TASK_TARGET_INVALID';end if;
  if not exists(select 1 from public.price_list where sku=item->>'sku') then raise exception 'TASK_UNKNOWN_SKU';end if;
  target:=target||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',left(item->>'product',500),'qty',(item->>'qty')::numeric));
  base:=base||jsonb_build_object(item->>'sku',public.crm_tasks_daily_qty_v4(legal,item->>'sku',(now() at time zone 'Europe/Minsk')::date));
 end loop;
 if t.criteria='Автоматическая сверка товарных групп и количеств с дневными реализациями 1С' then
  target:=crm_private.task_group_targets_v6(t.ai_stock_items);
  if jsonb_array_length(target)=0 then raise exception 'TASK_TARGET_INVALID'; end if;
  select jsonb_object_agg(i->>'sku',crm_private.task_target_quantity_v6(legal,i,(now() at time zone 'Europe/Minsk')::date,now()))
  into base from jsonb_array_elements(target) i;
 end if;
 ready:=start_day>(now() at time zone 'Europe/Minsk')::date or exists(select 1 from public.crm_daily_sales_runs_v4 where branch='Витебск'
  and report_day=(now() at time zone 'Europe/Minsk')::date and source_message_at>=now()-interval '2 hours');
 insert into public.crm_task_contracts_v4(task_id,client_id,manager_name,branch,legal_key,route_id,route_day,week_start,control_at,approved_by,targets,baseline,baseline_ready)
 values(t.id,c.id,t.manager_name,'Витебск',legal,p_route,day,start_day,control,u.id,target,base,ready);
 insert into public.crm_task_events_v4(task_id,kind,actor_id,payload)values(t.id,'enrolled',u.id,jsonb_build_object('targets',target,'baseline_ready',ready,'route_id',p_route));
 return jsonb_build_object('enrolled',true,'baseline_ready',ready);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_tasks_reconcile_v4()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c record; item jsonb; rows jsonb; actual numeric; goal numeric; pct numeric; complete boolean;
 verified int:=0; checked int:=0; issue text; new_state text; d date; first_day date; last_day date; old_state text; cut_rows jsonb; cut_complete boolean; cut_issue boolean; cut_state text;
 baseline_run_id uuid; baseline_source_at timestamptz; recovered_baseline jsonb;
begin
 perform pg_advisory_xact_lock(hashtext('crm_tasks_reconcile_v4'));
 for c in select * from public.crm_task_contracts_v4 where state<>'cancelled' order by approved_at for update loop
  old_state:=c.state; rows:='[]'; complete:=true; pct:=0; issue:=null;
  first_day:=greatest(c.week_start,(c.approved_at at time zone 'Europe/Minsk')::date);
  last_day:=least((now() at time zone 'Europe/Minsk')::date,coalesce((select min(greatest(n.week_start,(n.approved_at at time zone 'Europe/Minsk')::date))-1 from public.crm_task_contracts_v4 n where n.legal_key=c.legal_key and n.week_start>c.week_start and n.state<>'cancelled'),'infinity'::date));
  if not c.baseline_ready then
   -- The mail can arrive after approval. Only its original timestamp can establish the baseline.
   select s.id,s.source_message_at into baseline_run_id,baseline_source_at
   from public.crm_daily_sales_runs_v4 s
   where s.branch=c.branch and s.report_day=(c.approved_at at time zone 'Europe/Minsk')::date
     and s.source_message_at between c.approved_at-interval '2 hours' and c.approved_at
   order by s.source_message_at desc,s.received_at desc,s.id desc
   limit 1;

   if found then
    select jsonb_object_agg(i->>'sku',coalesce((
     select sum(r.qty) from public.crm_daily_sales_rows_v4 r
     where r.run_id=baseline_run_id and r.legal_key=c.legal_key and r.sku=any(crm_private.task_target_matches_v6(i))
    ),0))
    into recovered_baseline from jsonb_array_elements(c.targets) i;

    update public.crm_task_contracts_v4
    set baseline=recovered_baseline,baseline_ready=true where task_id=c.task_id;
    c.baseline:=recovered_baseline;
    c.baseline_ready:=true;
    insert into public.crm_task_events_v4(task_id,kind,payload)
    values(c.task_id,'baseline_recovered',jsonb_build_object(
     'run_id',baseline_run_id,'source_message_at',baseline_source_at,'baseline',recovered_baseline));
   else
    issue:='Не зафиксирован исходный дневной срез на момент утверждения';
   end if;
  end if;
  for d in select generate_series(first_day,last_day,interval '1 day')::date loop
   if not exists(select 1 from public.crm_daily_sales_runs_v4 where branch=c.branch and report_day=d) then
    issue:=coalesce(issue,'Не поступил дневной отчёт за '||d::text);
   end if;
  end loop;
  -- Keep technical verification failures distinct from manager nonexecution.
  if now()>=c.control_at and not exists(select 1 from public.crm_daily_sales_runs_v4
   where branch=c.branch and report_day=(c.control_at at time zone 'Europe/Minsk')::date
   and source_message_at>=c.control_at-interval '2 hours') then
   issue:=coalesce(issue,'Нет контрольного отчёта перед пятницей 15:00');
  end if;
  for item in select value from jsonb_array_elements(c.targets) loop
   goal:=(item->>'qty')::numeric; actual:=0;
   for d in select generate_series(first_day,last_day,interval '1 day')::date loop
    actual:=actual+case when item ? 'group_key' then crm_private.task_target_quantity_v6(c.legal_key,item,d) else public.crm_tasks_daily_qty_v4(c.legal_key,item->>'sku',d) end;
   end loop;
   actual:=greatest(0,actual-case when first_day=(c.approved_at at time zone 'Europe/Minsk')::date then coalesce((c.baseline->>(item->>'sku'))::numeric,0) else 0 end);
   pct:=pct+least(1,actual/goal);
   if actual<goal then complete:=false; end if;
   rows:=rows||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',item->>'product',
     'target',goal,'actual',actual,'remaining',greatest(0,goal-actual))||case when item ? 'group_key' then jsonb_build_object('group_key',item->>'group_key','planned_skus',item->'planned_skus') else '{}'::jsonb end);
  end loop;
  pct:=round(pct/jsonb_array_length(c.targets)*100,2);
  new_state:=case when issue is null and complete then 'verified'
    when now()<c.control_at then 'in_progress'
    when issue is not null then 'check_error'
    when pct>0 then 'partial' else 'not_achieved' end;
  update public.crm_task_contracts_v4 set state=new_state,progress=rows,progress_pct=pct,checked_at=now(),check_issue=issue,
   verified_at=case when new_state='verified' then coalesce(verified_at,now()) else null end where task_id=c.task_id;
  if new_state='verified' then
   update public.tasks set done=true,result_achieved='yes',closed_by='Проверка 1С',done_at=coalesce(done_at,now()),
    fact_result=case when (c.targets->0) ? 'group_key' then 'План по утверждённым товарным группам подтверждён дневными отчётами 1С' else 'Все утверждённые SKU подтверждены дневными отчётами 1С' end,
    proof='Дневные срезы 1С: '||first_day::text||' — '||last_day::text,ai_check='achieved',ai_checked_at=now()
    where id=c.task_id;
   verified:=verified+1;
  elsif old_state='verified' then
   update public.tasks set done=false,result_achieved=null,closed_by=null,done_at=null,ai_check='unclear',fact_result='Повторная проверка: количество больше не подтверждает полный план',
    ai_check_note='Повторная сверка: возврат, исправление или отсутствие подтверждения',ai_checked_at=now()
    where id=c.task_id;
  end if;
  if now()>=c.control_at then
   cut_rows:='[]';cut_complete:=true;cut_issue:=not c.baseline_ready;
   for d in select generate_series(first_day,(c.control_at at time zone 'Europe/Minsk')::date,interval '1 day')::date loop
    if not exists(select 1 from public.crm_daily_sales_runs_v4 where branch=c.branch and report_day=d and source_message_at<=c.control_at)then cut_issue:=true;end if;
   end loop;
   if not exists(select 1 from public.crm_daily_sales_runs_v4 where branch=c.branch and report_day=(c.control_at at time zone 'Europe/Minsk')::date and source_message_at between c.control_at-interval '2 hours' and c.control_at)then cut_issue:=true;end if;
   for item in select value from jsonb_array_elements(c.targets)loop
    goal:=(item->>'qty')::numeric;actual:=0;
    for d in select generate_series(first_day,(c.control_at at time zone 'Europe/Minsk')::date,interval '1 day')::date loop
     actual:=actual+case when item ? 'group_key' then crm_private.task_target_quantity_v6(c.legal_key,item,d,c.control_at) else public.crm_tasks_daily_qty_asof_v4(c.legal_key,item->>'sku',d,c.control_at) end;
    end loop;
    actual:=greatest(0,actual-case when first_day=(c.approved_at at time zone 'Europe/Minsk')::date then coalesce((c.baseline->>(item->>'sku'))::numeric,0)else 0 end);
    if actual<goal then cut_complete:=false;end if;
    cut_rows:=cut_rows||jsonb_build_array(jsonb_build_object('sku',item->>'sku','product',item->>'product','target',goal,'actual',actual,'remaining',greatest(0,goal-actual))||case when item ? 'group_key' then jsonb_build_object('group_key',item->>'group_key','planned_skus',item->'planned_skus') else '{}'::jsonb end);
   end loop;
   cut_state:=case when cut_issue then 'check_error' when cut_complete then 'verified'
    when exists(select 1 from jsonb_array_elements(cut_rows)x where(x->>'actual')::numeric>0)then 'partial'else 'not_achieved'end;
   update public.crm_task_contracts_v4 set cutoff_state=cut_state,cutoff_progress=cut_rows,cutoff_checked_at=now()where task_id=c.task_id;
  end if;
  if old_state<>new_state then
   insert into public.crm_task_events_v4(task_id,kind,payload)values(c.task_id,'verification',jsonb_build_object('from',old_state,'to',new_state,'progress',rows,'issue',issue));
  end if;
  checked:=checked+1;
 end loop;
 return jsonb_build_object('checked',checked,'verified',verified);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_context_v6(p_client uuid, p_route uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; history jsonb; previous jsonb; saved jsonb; point_address text; linked_history_id uuid; legal_history boolean; monthly public.crm_shelf_scans_v4; outlet_skus integer;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 linked_history_id:=(crm_private.shelf_point_history_link_v1(p_client,r)).history_client_id;
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
   return jsonb_build_object('eligible',false);
 end if;
 with linked as (
   select p_client as id
   union
   select linked_history_id where linked_history_id is not null
   union
   select member.client_id from public.client360_entity_clients_v1 source
   join public.client360_entity_clients_v1 member using(entity_id)
   where source.client_id=p_client and public.crm_tasks_access_v4(member.client_id,r.manager_name)
 ), shipped as (
   select btrim(p.sku) sku, max(p.month) last_month, bool_or(p.client_id<>p_client) from_legal,
     (array_agg(nullif(btrim(p.product),'') order by p.month desc,p.product) filter (where nullif(btrim(p.product),'') is not null))[1] product
   from linked l join public.purchase_history p on p.client_id=l.id
   where p.month<=r.visit_date and p.qty>0 and nullif(btrim(p.sku),'') is not null
   group by btrim(p.sku)
 )
 select coalesce(jsonb_agg(to_jsonb(s)-'from_legal' order by s.last_month desc,s.sku),'[]'::jsonb),
   coalesce(bool_or(s.from_legal),false) into history,legal_history from shipped s;

 select jsonb_build_object('items',s.items,'at',s.created_at,'note',s.merchandising_note) into saved
 from public.crm_shelf_scans_v4 s where s.client_id=p_client and s.route_id=p_route
 order by s.created_at desc,s.id desc limit 1;

 if r.physical_point_id is not null then
   select p.address into point_address from public.route_physical_points p where p.id=r.physical_point_id;
   select jsonb_build_object('items',s.items,'at',s.created_at) into previous
   from public.crm_shelf_scans_v4 s join public.route_plans past on past.id=s.route_id
   where (s.client_id in(p_client,linked_history_id) and s.physical_point_id=r.physical_point_id
       or (s.client_id=p_client and s.physical_point_id is null and linked_history_id is not null
           and (crm_private.shelf_point_history_link_v1(p_client,past)).point_id=r.physical_point_id))
     and past.visit_date<r.visit_date
     and public.crm_tasks_access_v4(s.client_id,s.manager_name)
   order by past.visit_date desc,s.created_at desc,s.id desc limit 1;
 end if;
 monthly:=crm_private.task_monthly_scan_v6(p_client,r);
 select sku_count into outlet_skus from public.clients where id=p_client;
 return jsonb_build_object('eligible',true,'excel_enabled',greatest(coalesce(outlet_skus,0),jsonb_array_length(history))>=100,'month_due',monthly.id is null,
  'monthly_at',monthly.created_at,'address',coalesce(nullif(btrim(point_address),''),r.address),'items',history,'legal_history',legal_history,'previous',previous,'saved',saved);
end $function$;

CREATE OR REPLACE FUNCTION public.crm_shelf_visit_save_v6(p_client uuid, p_route uuid, p_request uuid, p_items jsonb, p_transcript text DEFAULT ''::text, p_note text DEFAULT ''::text, p_photos jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.route_plans; item jsonb; resolved_sku text; outcome text; counts text; path text;
 seen text[]:='{}'; saved public.crm_shelf_scans_v4; storage_items jsonb:='[]'; ctx jsonb; product text; monthly public.crm_shelf_scans_v4;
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

 perform pg_advisory_xact_lock(hashtextextended('shelf-month:'||crm_private.task_shelf_point_v6(p_client,r)||':'||to_char(r.visit_date,'YYYY-MM'),0));
 monthly:=crm_private.task_monthly_scan_v6(p_client,r);
 if monthly.id is not null and monthly.id<>p_request then raise exception 'SHELF_MONTH_DONE'; end if;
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

CREATE OR REPLACE FUNCTION public.crm_shelf_plan_enroll_v4()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if exists(select 1 from public.tasks t where t.id=new.task_id and t.criteria='Автоматическая сверка товарных групп и количеств с дневными реализациями 1С') then
   return new;
 end if;
 if new.route_id is not null and not crm_private.shelf_large_client_v6(new.client_id) then
   insert into public.crm_shelf_plans_v4(route_id,client_id,task_id,manager_name,route_day)
   values(new.route_id,new.client_id,new.task_id,new.manager_name,new.route_day)
   on conflict(route_id) do nothing;
 end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.crm_shelf_plan_complete_v4()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 update public.crm_shelf_plans_v4 set scan_id=new.id where route_id=new.route_id and client_id=new.client_id and new.created_at>=created_at;
 update public.crm_shelf_plans_v4 s set scan_id=new.id
 from public.route_plans scan_route,public.route_plans planned_route
 where scan_route.id=new.route_id and planned_route.id=s.route_id
   and s.route_day>=date_trunc('month',scan_route.visit_date)::date
   and s.route_day<(date_trunc('month',scan_route.visit_date)+interval '1 month')::date
   and (s.client_id=new.client_id or (new.physical_point_id is not null and planned_route.physical_point_id=new.physical_point_id))
   and crm_private.task_shelf_point_v6(s.client_id,planned_route)=crm_private.task_shelf_point_v6(new.client_id,scan_route)
   and s.scan_id is null;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.crm_task_complete_potential_v5(p_task uuid, p_fact text, p_next text, p_date date, p_achieved boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.crm_task_assignments_v5;t public.tasks;r public.route_plans;
begin
 select * into a from public.crm_task_assignments_v5 where task_id=p_task for update;
 if not found or a.kind<>'potential' or a.cancelled or not public.crm_tasks_access_v4(a.client_id,a.manager_name) then raise exception 'TASK_COMPLETE_FORBIDDEN' using errcode='42501';end if;
 if p_achieved is not true or coalesce(length(btrim(p_fact)),0)<10 or length(p_fact)>2000
 or coalesce(length(btrim(p_next)),0)<3 or length(p_next)>1000 or p_date is null then raise exception 'TASK_RESULT_REQUIRED';end if;
 if a.stage='profile' and a.profile_confirmed_at is null then raise exception 'TASK_PROFILE_REQUIRED';end if;
 select * into r from public.route_plans where id=a.route_id;
 if not exists(select 1 from public.crm_shelf_plans_v4 where task_id=p_task and scan_id is not null)
   and (r.id is null or (crm_private.task_monthly_scan_v6(a.client_id,r)).id is null) then raise exception 'TASK_SHELF_REQUIRED'; end if;
 perform public.crm_task_report_v4(p_task,p_fact,'',p_next,p_date);
 update public.tasks set done=true,result_achieved='yes',done_at=coalesce(done_at,now()),closed_by=(select name from public.users where id=auth.uid()) where id=p_task returning * into t;
 update public.crm_task_assignments_v5 set completed_at=coalesce(completed_at,now()) where task_id=p_task;
 insert into public.crm_task_events_v4(task_id,kind,actor_id,payload)values(p_task,'potential_stage_completed',auth.uid(),jsonb_build_object('fact',p_fact,'next',p_next,'date',p_date));
 return jsonb_build_object('task',to_jsonb(t),'closed',true,'sale_confirmed',false);
end $function$;

create or replace function public.crm_shelf_catalog_v1(p_client uuid,p_route uuid,p_skus text[])
returns table(sku text,product text,subgroup text)
language plpgsql stable security definer set search_path='' as $$
declare r public.route_plans;
begin
 r:=crm_private.shelf_route_v6(p_client,p_route);
 if coalesce(r.is_network_point,false) or r.network_point_id is not null then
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
