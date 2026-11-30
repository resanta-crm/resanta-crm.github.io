create table crm_private.sales_price_workbook_v1(
 sku text primary key check(btrim(sku)<>'' and sku !~ '^900(/|$)'),
 product text not null, group_code text not null check(group_code<>'900'), category text not null,
 subgroup_code text not null, subgroup text not null
);
alter table crm_private.sales_price_workbook_v1 enable row level security;
revoke all on crm_private.sales_price_workbook_v1 from public,anon,authenticated;
create function crm_private.sales_report_catalog_v2()
returns table(sku text,product text,category text,subgroup text)
language sql stable set search_path='' as $$
 select sku,product,category,subgroup from crm_private.sales_price_workbook_v1
 union all
 select sku,product,category,subgroup from public.price_list
 where not exists(select from crm_private.sales_price_workbook_v1)
$$;
revoke all on function crm_private.sales_report_catalog_v2() from public,anon,authenticated;

create table crm_private.gps_day_reviews_v1(
 id uuid primary key default gen_random_uuid(),manager_id uuid not null references public.users(id),review_day date not null,
 decision text not null check(decision in ('confirmed','not_confirmed')),
 reason text not null check(length(btrim(reason)) between 5 and 1000),
 actor_id uuid not null references public.users(id),request_id uuid not null,
 created_at timestamptz not null default clock_timestamp(),unique(actor_id,request_id)
);
create index gps_day_reviews_latest_v1 on crm_private.gps_day_reviews_v1(manager_id,review_day,created_at desc,id desc);
alter table crm_private.gps_day_reviews_v1 enable row level security;
revoke all on crm_private.gps_day_reviews_v1 from public,anon,authenticated;

create function crm_private.gps_days_for_review_v1(p_from date,p_to date)
returns table(manager_id uuid,manager text,work_date date,plans integer,workday_id uuid,active boolean)
language sql stable set search_path='' as $$
 with managers as (
  select u.id,u.name from public.users u where u.role='manager' and u.region='Витебск'
   and u.name in ('Ачинович','Руднев','Шкуран')
 ), points as (
  select m.id,r.visit_date as day,count(*)::integer plans
  from managers m join public.route_plans r on r.manager_name=m.name
  where r.visit_date between p_from and p_to and (r.approved or r.review_status='approved')
   and not coalesce(r.removed,false) and not coalesce(r.is_office_day,false)
  group by m.id,r.visit_date
 ), dates as (
  select id,day from points
  union select m.id,w.work_date from managers m join public.gps_workdays w on w.user_id=m.id
   where w.work_date between p_from and p_to
  union select m.id,v.date from managers m join public.visits v on coalesce(nullif(v.manager_name,''),(select name from public.users where id=v.manager_id))=m.name
   where v.date between p_from and p_to and not v.is_duplicate
 )
 select m.id,m.name,d.day,coalesce(pt.plans,0),w.id,
  coalesce(w.status='active',d.day>=timezone('Europe/Minsk',now())::date)
 from dates d join managers m on m.id=d.id left join points pt on pt.id=d.id and pt.day=d.day
 left join lateral (
  select g.id,g.status from public.gps_workdays g where g.user_id=m.id and g.work_date=d.day
  order by (g.status='active') desc,g.started_at desc nulls last,g.id limit 1
 ) w on true
$$;
revoke all on function crm_private.gps_days_for_review_v1(date,date) from public,anon,authenticated;

create function public.crm_gps_day_review_list_v1(p_from date,p_to date,p_manager text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or not public.gps_has_control_access() then raise exception 'GPS_DAY_FORBIDDEN' using errcode='42501';end if;
 if p_from is null or p_to is null or p_from>p_to or p_to-p_from>41 or p_to>timezone('Europe/Minsk',now())::date then
  raise exception 'GPS_DAY_RANGE' using errcode='22023';end if;
 select coalesce(jsonb_agg(to_jsonb(d)||jsonb_build_object('review',to_jsonb(r)-'request_id'-'actor_id','reviewer',u.name)
  order by d.work_date desc,d.manager),'[]'::jsonb) into result
 from crm_private.gps_days_for_review_v1(p_from,p_to) d
 left join lateral (
  select * from crm_private.gps_day_reviews_v1 x where x.manager_id=d.manager_id and x.review_day=d.work_date
  order by x.created_at desc,x.id desc limit 1
 ) r on true
 left join public.users u on u.id=r.actor_id
 where p_manager is null or p_manager='all' or d.manager=p_manager;
 return result;
end $$;
create function public.crm_gps_day_review_save_v1(p_manager uuid,p_day date,p_decision text,p_reason text,p_previous uuid,p_request uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d record; previous uuid; saved crm_private.gps_day_reviews_v1; note text:=btrim(coalesce(p_reason,''));
begin
 if auth.uid() is null or not public.gps_has_control_access() then raise exception 'GPS_DAY_FORBIDDEN' using errcode='42501';end if;
 if p_manager is null or p_day is null or p_request is null or p_decision is null or p_decision not in ('confirmed','not_confirmed')
  or length(note) not between 5 and 1000 or p_day>timezone('Europe/Minsk',now())::date then raise exception 'GPS_DAY_FIELDS' using errcode='22023';end if;
 select * into d from crm_private.gps_days_for_review_v1(p_day,p_day) x where x.manager_id=p_manager;
 if not found or d.active then raise exception 'GPS_DAY_NOT_FINISHED' using errcode='22023';end if;
 perform pg_advisory_xact_lock(hashtextextended('gps-day:'||p_manager::text||':'||p_day::text,0));
 select * into saved from crm_private.gps_day_reviews_v1 x where x.actor_id=auth.uid() and x.request_id=p_request;
 if found then
  if (saved.manager_id,saved.review_day,saved.decision,saved.reason) is distinct from (p_manager,p_day,p_decision,note)
   then raise exception 'GPS_DAY_CHANGED';end if;
  return to_jsonb(saved)-'request_id'-'actor_id';
 end if;
 select id into previous from crm_private.gps_day_reviews_v1 x where x.manager_id=p_manager and x.review_day=p_day
 order by x.created_at desc,x.id desc limit 1;
 if previous is distinct from p_previous then raise exception 'GPS_DAY_CHANGED';end if;
 insert into crm_private.gps_day_reviews_v1(manager_id,review_day,decision,reason,actor_id,request_id)
 values(p_manager,p_day,p_decision,note,auth.uid(),p_request) returning * into saved;
 return to_jsonb(saved)-'request_id'-'actor_id';
end $$;
revoke all on function public.crm_gps_day_review_list_v1(date,date,text),public.crm_gps_day_review_save_v1(uuid,date,text,text,uuid,uuid) from public,anon;
grant execute on function public.crm_gps_day_review_list_v1(date,date,text),public.crm_gps_day_review_save_v1(uuid,date,text,text,uuid,uuid) to authenticated;

create function public.crm_support_take_v2(p_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t public.crm_support_tickets_v1;
begin
 if not private.crm_support_approver_v1() then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501';end if;
 select * into t from public.crm_support_tickets_v1 where id=p_id for update;
 if not found then raise exception 'SUPPORT_FORBIDDEN' using errcode='42501';end if;
 if t.status='in_progress' then return to_jsonb(t);end if;
 if t.status not in ('approved','awaiting_approval') or t.analyzed_revision<t.revision then raise exception 'SUPPORT_TAKE_STATE';end if;
 update public.crm_support_tickets_v1 set status='in_progress',updated_at=now() where id=t.id returning * into t;
 insert into public.crm_support_events_v1(ticket_id,actor_id,kind,body)
 values(t.id,auth.uid(),'in_progress','Руководитель взял обращение в работу.');
 return to_jsonb(t);
end $$;
revoke all on function public.crm_support_take_v2(uuid) from public,anon;
grant execute on function public.crm_support_take_v2(uuid) to authenticated;

-- Keep triage active outside business hours as well. Existing worker only calls the model when it has pending work.
select cron.schedule('crm-support-triage-3h-v1','*/10 * * * *',
 $$select public.crm_support_close_verified_v2(); select public.crm_support_dispatch_v1('triage',false)$$);

create or replace function public.crm_sales_price_catalog_v1(p_category text default null,p_subgroup text default null,p_search text default '',p_limit integer default 25,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.users:=crm_private.client_actor_v1();
 q text:=lower(left(btrim(coalesce(p_search,'')),120));
 begin_at integer:=greatest(0,least(10000,coalesce(p_offset,0)));
 size integer:=greatest(1,least(60,coalesce(p_limit,25)));
 output jsonb;
begin
 if coalesce(a.access_scope,'standard')<>'standard' then raise exception 'not_authorized' using errcode='42501';end if;
 with catalog as materialized (
  select btrim(sku) sku,coalesce(nullif(btrim(product),''),btrim(sku)) product,
   coalesce(nullif(btrim(category),''),'Без группы') category,coalesce(nullif(btrim(subgroup),''),'Без подгруппы') subgroup
  from crm_private.sales_report_catalog_v2() where nullif(btrim(sku),'') is not null
 ), categories as (
  select category,jsonb_agg(subgroup order by subgroup) subgroups
  from (select distinct category,subgroup from catalog) x group by category
 ), matching as materialized (
  select * from catalog where (p_category is null or category=p_category) and (p_subgroup is null or subgroup=p_subgroup)
   and (q='' or strpos(lower(sku),q)>0 or strpos(lower(product),q)>0)
 ), page as (
  select * from matching order by (lower(sku)=q) desc,product,sku limit size offset begin_at
 )
 select jsonb_build_object('groups',(select coalesce(jsonb_agg(to_jsonb(c) order by c.category),'[]'::jsonb) from categories c),
  'total',(select count(*) from matching),'items',(select coalesce(jsonb_agg(to_jsonb(p) order by (lower(p.sku)=q) desc,p.product,p.sku),'[]'::jsonb) from page p))
 into output;
 return output;
end $$;
revoke all on function public.crm_sales_price_catalog_v1(text,text,text,integer,integer) from public,anon;
grant execute on function public.crm_sales_price_catalog_v1(text,text,text,integer,integer) to authenticated;

create or replace function public.crm_sales_nomenclature_v1(p_from date,p_to date,p_previous_from date,p_previous_to date,
 p_manager text default null,p_category text default null,p_subgroup text default null,p_sku text default null,p_search text default '',
 p_view text default 'items',p_limit integer default 25,p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 a public.users:=crm_private.client_actor_v1();
 manager text:=nullif(btrim(p_manager),'');
 q text:=lower(left(btrim(coalesce(p_search,'')),120));
 today date:=timezone('Europe/Minsk',now())::date;
 include_shop boolean;
 sales_period date;
 shop_period date;
 sales_at timestamptz;
 shop_at timestamptz;
 sales_day date;
 shop_day date;
 size integer:=greatest(1,least(60,coalesce(p_limit,25)));
 begin_at integer:=greatest(0,least(10000,coalesce(p_offset,0)));
 output jsonb;
begin
 if coalesce(a.access_scope,'standard')<>'standard' then raise exception 'not_authorized' using errcode='42501';end if;
 if lower(manager)='all' then manager:=null;end if;
 if a.role='manager' then
  if manager is not null and lower(manager)<>lower(btrim(a.name)) then raise exception 'not_authorized' using errcode='42501';end if;
  manager:=btrim(a.name);
 end if;
 include_shop:=a.role='boss' and manager is null and a.id in (
    '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid,'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid);
 if p_from is null or p_to is null or p_previous_from is null or p_previous_to is null
   or p_from>p_to or p_previous_from>p_previous_to or least(p_from,p_previous_from)<date '2023-01-01'
   or greatest(p_to,p_previous_to)>today or p_to>=p_from+interval '3 years'
   or p_previous_to>=p_previous_from+interval '3 years' or p_view is null or p_view not in ('items','clients')
   or (p_category is null and p_subgroup is null and p_sku is null and q='') then
   raise exception 'invalid_sales_selection' using errcode='22023';
 end if;
 select (report_period||'-01')::date,source_message_at into sales_period,sales_at
 from public.crm_import_status where source='sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
 if include_shop then
  select (report_period||'-01')::date,source_message_at into shop_period,shop_at
  from public.crm_import_status where source='triovist_sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
 end if;
 sales_day:=timezone('Europe/Minsk',sales_at)::date;
 shop_day:=timezone('Europe/Minsk',shop_at)::date;
 with periods(pos,from_date,to_date) as (
  values(1,p_from,p_to),(2,p_previous_from,p_previous_to)
 ), months as materialized (
  select p.*,m::date as month,(m+interval '1 month - 1 day')::date month_end
  from periods p cross join lateral generate_series(date_trunc('month',p.from_date),date_trunc('month',p.to_date),interval '1 month') m
 ), coverage as materialized (
  select g.pos,g.from_date,g.to_date,bool_and(g.ok) complete,
   coalesce(jsonb_agg(to_char(g.month,'YYYY-MM') order by g.month) filter(where not g.ok),'[]'::jsonb) missing
  from (
   select m.*,coalesce(m.from_date<=m.month and exists(select from public.purchase_history ph
        where ph.month=m.month and public.crm_client_exact_key_v236204(ph.client_name)<>'итого') and (
        (m.month_end<today and m.to_date>=m.month_end and (m.month is distinct from sales_period or sales_day>=m.month_end)) or
        (m.month=sales_period and least(m.to_date,m.month_end)=sales_day)
       ) and (not include_shop or (i.month is not null and (
         (m.month_end<today and m.to_date>=m.month_end and (m.month is distinct from shop_period or shop_day>=m.month_end)) or
         (m.month=shop_period and least(m.to_date,m.month_end)=shop_day and shop_at=sales_at)
       ))),false) ok
   from months m left join public.triovist_sales_imports i on include_shop and i.month=m.month
  ) g group by g.pos,g.from_date,g.to_date
 ), items as materialized (
  select btrim(sku) sku,max(coalesce(nullif(btrim(product),''),btrim(sku))) product,
    max(coalesce(nullif(btrim(category),''),'Без группы')) category,max(coalesce(nullif(btrim(subgroup),''),'Без подгруппы')) subgroup
  from crm_private.sales_report_catalog_v2() p where nullif(btrim(p.sku),'') is not null
   and (p_sku is null or btrim(p.sku)=btrim(p_sku))
   and (p_category is null or coalesce(nullif(btrim(category),''),'Без группы')=p_category)
   and (p_subgroup is null or coalesce(nullif(btrim(subgroup),''),'Без подгруппы')=p_subgroup)
   and (p_sku is not null or q='' or strpos(lower(p.sku),q)>0 or strpos(lower(p.product),q)>0)
  group by btrim(sku)
 ), field_rows as materialized (
  select ph.month,ph.client_id,ph.client_name,ph.manager_name,k.sku,ph.qty,ph.revenue
  from items k join public.purchase_history ph on btrim(ph.sku)=k.sku
  where (ph.month between date_trunc('month',p_from)::date and p_to
      or ph.month between date_trunc('month',p_previous_from)::date and p_previous_to)
    and public.crm_client_exact_key_v236204(ph.client_name)<>'итого'
 ), names as materialized (
  select c.id,c.name,c.manager_name,c.name match_name from public.clients c
  where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  union all
  select c.id,c.name,c.manager_name,a2.alias_name from public.clients c join public.client_aliases a2 on a2.client_id=c.id
  where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 ), keyed as materialized (
  select id,name,manager_name,public.crm_client_key(match_name) exact_key,
   public.crm_client_legal_key_v236374(match_name) legal_key from names
 ), exact_names as (
  select exact_key,min(id::text) id,max(name) name,min(manager_name) manager_name
   from keyed where exact_key<>'' group by exact_key having count(distinct id)=1
 ), legal_names as (
  select legal_key,case when count(distinct id)=1 then min(id::text) end id,
   case when count(distinct id)=1 then max(name) end name,
   case when count(distinct manager_name)=1 then min(manager_name) end manager_name
   from keyed where legal_key<>'' group by legal_key
 ), sold_names as materialized (
  select x.client_name,public.crm_client_key(x.client_name) exact_key,public.crm_client_legal_key_v236374(x.client_name) legal_key
  from (select distinct client_name from field_rows) x
 ), resolved as (
  select r.month,r.sku,r.qty,r.revenue,
   coalesce(c.id::text,e.id,l.id,'name:'||coalesce(n.exact_key,'')) client_key,
   coalesce(c.name,e.name,l.name,nullif(btrim(r.client_name),''),'Клиент не указан') label,
   coalesce(c.manager_name,e.manager_name,l.manager_name,r.manager_name) manager_name,'field' channel
  from field_rows r left join public.clients c on c.id=r.client_id and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  left join sold_names n on n.client_name=r.client_name
  left join exact_names e on c.id is null and n.exact_key=e.exact_key
  left join legal_names l on c.id is null and e.id is null and n.legal_key=l.legal_key
  union all
  select o.month,k.sku,o.qty,o.revenue,'triovist',coalesce(nullif(btrim(o.client_name),''),'Триовист'),null,'triovist'
  from items k join public.triovist_sales_override o on o.sku=k.sku
  where include_shop and (o.month between date_trunc('month',p_from)::date and p_to
      or o.month between date_trunc('month',p_previous_from)::date and p_previous_to)
 ), scoped as materialized (
  select m.pos,s.* from months m join resolved s on s.month=m.month
  where manager is null or lower(btrim(coalesce(s.manager_name,'')))=lower(manager)
 ), aggregates as (
  select case when p_view='items' then sku else client_key end item_key,
   max(case when p_view='clients' then label end) client_name,
   max(case when p_view='clients' then channel end) channel,
   sum(qty) filter(where pos=1) qty,sum(qty) filter(where pos=2) previous_qty,
   round(sum(revenue) filter(where pos=1),2) revenue,round(sum(revenue) filter(where pos=2),2) previous_revenue
  from scoped group by 1
 ), totals as (
  select sum(qty) filter(where pos=1) qty,sum(qty) filter(where pos=2) previous_qty,
   round(sum(revenue) filter(where pos=1),2) revenue,round(sum(revenue) filter(where pos=2),2) previous_revenue from scoped
 ), availability as (
  select bool_and(complete) filter(where pos=1) first_ok,bool_and(complete) filter(where pos=2) second_ok from coverage
 ), response_rows as (
  select g.item_key,coalesce(i.product,g.client_name) label,i.sku,i.category,i.subgroup,g.channel,
   case when a1.first_ok then coalesce(g.qty,0) end qty,case when a1.second_ok then coalesce(g.previous_qty,0) end previous_qty,
   case when a1.first_ok then coalesce(g.revenue,0) end revenue,case when a1.second_ok then coalesce(g.previous_revenue,0) end previous_revenue
  from aggregates g cross join availability a1 left join items i on p_view='items' and i.sku=g.item_key
 ), page as (
  select * from response_rows order by revenue desc nulls last,previous_revenue desc nulls last,label,item_key limit size offset begin_at
 )
 select jsonb_build_object('items',(select coalesce(jsonb_agg(to_jsonb(p) order by p.revenue desc nulls last,p.previous_revenue desc nulls last,p.label,p.item_key),'[]'::jsonb) from page p),
   'total',(select count(*) from response_rows),'include_triovist',include_shop,'source_message_at',sales_at,
   'periods',(select jsonb_agg(to_jsonb(c) order by c.pos) from coverage c),
   'summary',jsonb_build_object('qty',case when a1.first_ok then coalesce(t.qty,0) end,
    'previous_qty',case when a1.second_ok then coalesce(t.previous_qty,0) end,
    'revenue',case when a1.first_ok then coalesce(t.revenue,0) end,
    'previous_revenue',case when a1.second_ok then coalesce(t.previous_revenue,0) end))
 into output from totals t cross join availability a1;
 return output;
end $$;
