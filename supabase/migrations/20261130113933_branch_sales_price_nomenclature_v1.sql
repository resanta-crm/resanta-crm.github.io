create or replace function public.crm_branch_sales_periods_v1(
  p_from date default null, p_to date default null,
  p_previous_from date default null, p_previous_to date default null,
  p_manager text default null
) returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  actor public.users;
  manager text;
  include_shop boolean;
  today date:=timezone('Europe/Minsk',now())::date;
  sales_period date;
  shop_period date;
  sales_at timestamptz;
  shop_at timestamptz;
  sales_day date;
  shop_day date;
  first_from date:=p_from;
  first_to date:=p_to;
  second_from date:=p_previous_from;
  second_to date:=p_previous_to;
  totals jsonb;
begin
  actor:=crm_private.client_actor_v1();
  manager:=case when actor.role='manager' then actor.name else nullif(btrim(p_manager),'') end;
  if lower(manager)='all' then manager:=null; end if;
  if actor.role='manager' and (manager is null or
    coalesce(nullif(btrim(p_manager),''),actor.name) not in ('all',actor.name)) then
    raise exception 'not_authorized' using errcode='42501';
  end if;
  include_shop:=actor.role='boss' and manager is null and actor.id in (
    '544fb1e2-ef70-44de-bc62-e0e1596a4bfc'::uuid,'ba55dfe5-7e48-4f1f-b40e-674c7752fe1a'::uuid
  );
  select (report_period||'-01')::date,source_message_at into sales_period,sales_at
  from public.crm_import_status where source='sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
  if include_shop then
    select (report_period||'-01')::date,source_message_at into shop_period,shop_at
    from public.crm_import_status where source='triovist_sales' and status='ok' and report_period ~ '^\d{4}-\d{2}$';
  end if;
  sales_day:=timezone('Europe/Minsk',sales_at)::date;
  shop_day:=timezone('Europe/Minsk',shop_at)::date;
  if p_from is null and p_to is null and p_previous_from is null and p_previous_to is null then
    first_from:=date_trunc('month',today)::date;
    first_to:=case when sales_period=first_from and sales_day between first_from and today then sales_day else today end;
    second_from:=(first_from-interval '1 year')::date;
    second_to:=(first_to-interval '1 year')::date;
  end if;
  if first_from is null or first_to is null or second_from is null or second_to is null
    or first_from<date '2023-01-01' or second_from<date '2023-01-01'
    or first_from>first_to or second_from>second_to or first_to>today or second_to>today
    or first_to>=first_from+interval '3 years' or second_to>=second_from+interval '3 years' then
    raise exception 'invalid_period' using errcode='22023';
  end if;

  with periods(pos,from_date,to_date) as (
    values(1,first_from,first_to),(2,second_from,second_to)
  ), bins as materialized (
    select p.*,m::date as month,(m+interval '1 month - 1 day')::date month_end,
      greatest(p.from_date,m::date) slice_from,least(p.to_date,(m+interval '1 month - 1 day')::date) slice_to
    from periods p cross join lateral generate_series(
      date_trunc('month',p.from_date),date_trunc('month',p.to_date),interval '1 month'
    ) m
  ), months as materialized (select distinct month from bins),
  active_clients as materialized (
    select c.id,c.name,c.manager_name from public.clients c
    where manager is not null and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  ), names as materialized (
    select c.id,c.name,c.manager_name from active_clients c
    union all
    select c.id,a.alias_name,c.manager_name from public.client_aliases a join active_clients c on c.id=a.client_id
  ), exact_map as materialized (
    select k,min(manager_name) manager_name from
    (select public.crm_client_key(name) k,id,manager_name from names) s
    where k<>'' group by k having count(distinct id)=1
  ), legal_map as materialized (
    select k,min(manager_name) manager_name from
    (select public.crm_client_legal_key_v236374(name) k,manager_name from names) s
    where k<>'' group by k having count(distinct manager_name)=1
  ), fields as (
    select ph.month,count(*) row_count,coalesce(sum(ph.revenue) filter(where manager is null
      or lower(btrim(coalesce(c.manager_name,e.manager_name,l.manager_name,ph.manager_name,'')))=lower(manager)),0) amount
    from months m join public.purchase_history ph on ph.month=m.month
    left join active_clients c on c.id=ph.client_id
    left join exact_map e on manager is not null and c.id is null and e.k=public.crm_client_key(ph.client_name)
    left join legal_map l on manager is not null and c.id is null and e.k is null and l.k=public.crm_client_legal_key_v236374(ph.client_name)
    where public.crm_client_exact_key_v236204(ph.client_name)<>'итого'
    group by ph.month
  ), available as (
    select b.*,f.amount field_value,t.revenue shop_value,
      f.row_count is not null and b.slice_from=b.month and (
        (b.month_end<today and b.slice_to=b.month_end and (b.month is distinct from sales_period or sales_day>=b.month_end))
        or (b.month=sales_period and b.slice_to=sales_day)
      ) as field_ok,
      (not include_shop or (t.month is not null and b.slice_from=b.month and (
        (b.month_end<today and b.slice_to=b.month_end and (b.month is distinct from shop_period or shop_day>=b.month_end))
        or (b.month=shop_period and b.slice_to=shop_day and shop_at=sales_at)
      ))) as shop_ok
    from bins b left join fields f on f.month=b.month
    left join public.triovist_sales_imports t on include_shop and t.month=b.month
  ), grouped as (
    select pos,from_date,to_date,
      case when bool_and(field_ok) is true then round(sum(field_value),2) end field,
      case when include_shop and bool_and(shop_ok) is true then round(sum(shop_value),2) end triovist,
      bool_and(field_ok and shop_ok) is true complete,
      bool_and(slice_from=month and slice_to=month_end) full_months,
      count(*) months,
      jsonb_agg(jsonb_build_object('month',to_char(month,'YYYY-MM'),'from',slice_from,'to',slice_to,
        'field',case when field_ok then round(field_value,2) end,'complete',field_ok is true) order by month) field_months,
      coalesce(jsonb_agg(jsonb_build_object('from',slice_from,'to',slice_to,'field',field_ok is true,'triovist',shop_ok is true) order by month)
        filter(where field_ok is not true or shop_ok is not true),'[]'::jsonb) missing
    from available group by pos,from_date,to_date
  )
  select jsonb_agg(to_jsonb(g)||jsonb_build_object('total',case when g.complete then g.field+coalesce(g.triovist,0) end) order by pos)
  into totals from grouped g;
  return jsonb_build_object('periods',totals,'include_triovist',include_shop,'manager',manager,
    'source_message_at',sales_at,'shop_source_message_at',shop_at,'today',today);
end;
$$;

-- The catalogue is the current price list; sales facts remain in their original 1C feeds.
create function public.crm_sales_price_catalog_v1(p_category text default null,p_subgroup text default null,p_search text default '',p_limit integer default 25,p_offset integer default 0)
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
  from public.price_list where nullif(btrim(sku),'') is not null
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

create function public.crm_sales_nomenclature_v1(p_from date,p_to date,p_previous_from date,p_previous_to date,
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
  from public.price_list p where nullif(btrim(p.sku),'') is not null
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
revoke all on function public.crm_sales_nomenclature_v1(date,date,date,date,text,text,text,text,text,text,integer,integer) from public,anon;
grant execute on function public.crm_sales_nomenclature_v1(date,date,date,date,text,text,text,text,text,text,integer,integer) to authenticated;
