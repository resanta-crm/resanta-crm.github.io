create function crm_private.warehouse_price_catalog_v1()
returns table (sku text, product text, category text, subgroup text)
language sql stable set search_path = '' as $$
  with latest as materialized (
    select distinct on (sku_key) sku_key, nullif(btrim(p.product),'') product,
      nullif(btrim(p.category),'') category, nullif(btrim(p.subgroup),'') subgroup
    from public.price_list p
    cross join lateral (values(crm_private.warehouse_demand_sku_v1(p.sku))) k(sku_key)
    where k.sku_key <> ''
    order by sku_key, p.uploaded_at desc nulls last, p.id
  ), groups as (
    select lower(category) key, mode() within group (order by category) label
    from latest where category is not null group by 1
  ), subgroups as (
    select lower(category) category_key, lower(subgroup) key, mode() within group (order by subgroup) label
    from latest where category is not null and subgroup is not null group by 1,2
  )
  select l.sku_key,l.product,g.label,s.label
  from latest l
  left join groups g on g.key = lower(l.category)
  left join subgroups s on s.category_key = g.key and s.key = lower(l.subgroup);
$$;
revoke all on function crm_private.warehouse_price_catalog_v1() from public, anon, authenticated;

create or replace function public.warehouse_demand_stock_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  snapshot date;
  result jsonb;
begin
  perform crm_private.warehouse_demand_actor_v1('stock');
  select max(snapshot_date) into snapshot from public.triovist_chekhov_stock;
  select jsonb_agg(jsonb_build_object(
    'sku', s.sku, 'product', coalesce(p.product,s.product),
    'category', p.category, 'subgroup', p.subgroup, 'qty', s.qty_stock, 'box_qty', s.box_qty
  ) order by p.category nulls last,p.subgroup nulls last,s.sku) into result
  from public.triovist_chekhov_stock s
  left join crm_private.warehouse_price_catalog_v1() p on p.sku = crm_private.warehouse_demand_sku_v1(s.sku)
  where s.snapshot_date = snapshot;
  return jsonb_build_object('date',snapshot,'rows',coalesce(result,'[]'::jsonb));
end;
$$;

create or replace function public.warehouse_demand_read_v1(p_channel text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users;
  totals jsonb;
  batches jsonb;
begin
  if p_channel is null or p_channel not in ('triovist','field') then
    raise exception 'Выберите канал потребности' using errcode = '22023';
  end if;
  actor := crm_private.warehouse_demand_actor_v1(p_channel);
  select jsonb_agg(jsonb_build_object(
    'sku', d.sku, 'product', coalesce(p.product,c.product,v.product),
    'category', p.category, 'subgroup', p.subgroup,
    'qty', case p_channel when 'triovist' then d.triovist else d.field end
  ) order by p.category nulls last,p.subgroup nulls last,d.sku) into totals
  from crm_private.warehouse_demand_totals_v1(p_channel) d
  left join crm_private.warehouse_price_catalog_v1() p on p.sku = d.sku
  left join lateral (
    select s.product from public.triovist_chekhov_stock s where s.sku = d.sku
    order by s.snapshot_date desc nulls last limit 1
  ) c on p.product is null
  left join lateral (
    select s.product from public.stock_balances s where s.sku = d.sku and s.warehouse = 'Витебск'
    order by s.report_date desc nulls last limit 1
  ) v on p.product is null and c.product is null;
  select jsonb_agg(to_jsonb(b) order by b.created_at desc, b.id desc) into batches
  from (
    select id, actor_name, created_at, cancelled_at,
      jsonb_array_length(rows) as sku_count,
      (select sum(qty) from jsonb_to_recordset(rows) as lines(qty integer)) as qty
    from crm_private.warehouse_demand_batches_v1
    where channel = p_channel and (actor_id = actor.id or actor.role = 'boss')
    order by created_at desc, id desc
    limit 50
  ) b;
  return jsonb_build_object('rows',coalesce(totals,'[]'::jsonb),'batches',coalesce(batches,'[]'::jsonb));
end;
$$;

create or replace function public.warehouse_demand_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  chekhov_date date;
  vitebsk_date date;
  local_today date := timezone('Europe/Minsk',now())::date;
  month_start date := date_trunc('month',local_today)::date;
  excluded_groups text[] := array['71','73','76','900','901'];
  projection jsonb;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select max(snapshot_date) into chekhov_date from public.triovist_chekhov_stock;
  select max(report_date) into vitebsk_date from public.stock_balances where warehouse = 'Витебск';
  with catalog as materialized (
    select * from crm_private.warehouse_price_catalog_v1()
  ), demand as materialized (
    select d.*,d.triovist+d.field demand_total,p.product,p.category,p.subgroup,
      split_part(d.sku,'/',1) = any(excluded_groups) excluded
    from crm_private.warehouse_demand_totals_v1() d left join catalog p using(sku)
  ), chekhov as (
    select crm_private.warehouse_demand_sku_v1(sku) sku,max(product) product,
      greatest(0,sum(qty_stock)) qty,case when count(distinct box_qty) = 1 then min(box_qty) end box
    from public.triovist_chekhov_stock where snapshot_date = chekhov_date group by 1
  ), vitebsk as (
    select crm_private.warehouse_demand_sku_v1(sku) sku,max(product) product,
      case when count(qty_avail) = count(*) then greatest(0,sum(qty_avail)) end available
    from public.stock_balances where warehouse = 'Витебск' and report_date = vitebsk_date group by 1
  ), sales as (
    select p.sku,p.category,p.subgroup,sum(h.revenue) revenue
    from public.purchase_history h
    join catalog p on p.sku = crm_private.warehouse_demand_sku_v1(h.sku)
    where h.month >= month_start - interval '2 months' and h.month < month_start + interval '1 month'
      and p.category is not null and p.subgroup is not null
    group by p.sku,p.category,p.subgroup
    having sum(h.revenue)>0
  ), ranked as (
    select sku, sum(revenue) over (partition by category,subgroup) subgroup_revenue,
      coalesce(sum(revenue) over (
        partition by category,subgroup order by revenue desc,sku
        rows between unbounded preceding and 1 preceding
      ),0) prior_revenue
    from sales
  ), inputs as (
    select c.sku,coalesce(p.product,nullif(c.product,''),v.product) product,p.category,p.subgroup,
      c.qty chekhov,c.box,v.available vitebsk,coalesce(d.triovist,0) triovist,coalesce(d.field,0) field,
      coalesce(d.demand_total,0) demand_total,
      case when r.sku is null then null
           when r.prior_revenue < 0.80*r.subgroup_revenue then 'A'
           when r.prior_revenue < 0.95*r.subgroup_revenue then 'B'
           else 'C' end abc
    from chekhov c left join vitebsk v using (sku)
    left join demand d using (sku)
    left join catalog p using (sku)
    left join ranked r using (sku)
    where split_part(c.sku,'/',1) <> all(excluded_groups)
  ), expected as (
    select i.*, case when i.demand_total=0 then 0
      when i.vitebsk is not null then greatest(0,ceil(i.demand_total-i.vitebsk)) end recommended
    from inputs i
  ), rows as materialized (
    select e.*,case when e.recommended=0 then 0
      when e.recommended is not null and e.box>0 and trunc(e.box)=e.box then
        least(ceil(e.recommended/e.box),floor(e.chekhov/e.box))*e.box
      end as autoorder
    from expected e
  )
  select jsonb_build_object(
    'chekhov_date',chekhov_date,'vitebsk_date',vitebsk_date,
    'abc_start',to_char(month_start-interval '2 months','YYYY-MM'),'abc_month',to_char(month_start,'YYYY-MM'),
    'excluded_groups',excluded_groups,
    'sources_fresh',coalesce(local_today-chekhov_date between 0 and 7
                    and local_today-vitebsk_date between 0 and 2,false),
    'totals',jsonb_build_object(
      'demand_total',coalesce((select sum(d.demand_total) from demand d where not d.excluded),0),
      'autoorder',coalesce((select sum(r.autoorder) from rows r),0),
      'order_skus',(select count(*) from rows r where r.autoorder>0)
    ),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.category nulls last,r.subgroup nulls last,r.sku) from rows r),'[]'::jsonb),
    'missing_chekhov',coalesce((select jsonb_agg(to_jsonb(d)-'excluded' order by d.sku)
      from demand d where not d.excluded and not exists (select 1 from chekhov c where c.sku=d.sku)),'[]'::jsonb),
    'excluded_demand',coalesce((select jsonb_agg(to_jsonb(d)-'excluded' order by d.sku)
      from demand d where d.excluded),'[]'::jsonb)
  ) into projection;
  return projection || jsonb_build_object('fingerprint',md5(projection::text));
end;
$$;
