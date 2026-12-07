alter table crm_private.warehouse_demand_orders_v1
  add column kind text not null default 'autoorder' check (kind in ('autoorder','historic_calculation'));
alter table crm_private.warehouse_demand_order_lines_v1
  add column ordered_qty integer check (ordered_qty between 0 and qty),
  add column outcome text not null default 'ordered'
    check (outcome in ('ordered','covered','excluded','excess','shortfall','historic'));

-- The heading in the supplied report identifies the legal entity of its
-- first balance. Preserve both input columns before mapping either warehouse.
create function crm_private.warehouse_demand_supplier_stock_v2(p_day date)
returns table (sku text, product text, box numeric, source_stock numeric,
  source_nearby numeric, source_total numeric, chekhov numeric)
language sql stable set search_path = '' as $$
  with source as (
    select crm_private.warehouse_demand_sku_v1(s.sku) as sku, s.product, s.box_qty,
      s.qty_stock,s.qty_nearby,s.qty_total,
      (s.source_file like '[Организация ТЕХНОМИР] %'
       or (s.snapshot_date='2026-12-07' and s.imported_at='2026-12-07 13:03:01.89579+00'::timestamptz
           and s.source_file='Остатки (15).xlsx')) as technomir
    from public.triovist_chekhov_stock s where s.snapshot_date=p_day
  )
  select s.sku,max(s.product),case when count(distinct s.box_qty)=1 then min(s.box_qty) end,
    sum(s.qty_stock),sum(s.qty_nearby),sum(s.qty_total),
    sum(case when s.technomir then s.qty_nearby else s.qty_stock end)
  from source s where s.sku<>'' group by s.sku;
$$;
revoke all on function crm_private.warehouse_demand_supplier_stock_v2(date) from public,anon,authenticated;

create or replace function public.warehouse_demand_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  chekhov_date date;
  vitebsk_date date;
  local_today date := timezone('Europe/Minsk',now())::date;
  month_start date := date_trunc('month',local_today)::date;
  excluded_groups text[] := array['71','73','76','900','901'];
  projection jsonb;
  excess_page jsonb;
  excess_skus text[] := '{}'::text[];
  excess_offset integer := 0;
  excess_total integer;
  excess_ready boolean;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select max(snapshot_date) into chekhov_date from public.triovist_chekhov_stock where snapshot_date<=local_today;
  select max(report_date) into vitebsk_date from public.stock_balances where warehouse='Витебск' and report_date<=local_today;

  -- Use the same positive-perelimit result as the warehouse tab, including all pages.
  loop
    excess_page := public.warehouse_control_get_excess_smart_v23642('',500,excess_offset);
    excess_total := coalesce((excess_page->>'total')::integer,0);
    excess_skus := excess_skus || coalesce((
      select array_agg(crm_private.warehouse_demand_sku_v1(e->>'sku'))
      from jsonb_array_elements(excess_page->'rows') e where (e->>'excess_qty')::numeric>0
    ),'{}'::text[]);
    excess_offset := excess_offset + jsonb_array_length(excess_page->'rows');
    exit when excess_offset>=excess_total or jsonb_array_length(excess_page->'rows')=0;
  end loop;
  excess_ready := coalesce((excess_page->>'stock_date')::date=vitebsk_date and excess_offset=excess_total,false);

  with supplier as materialized (
    select * from crm_private.warehouse_demand_supplier_stock_v2(chekhov_date)
  ), vitebsk as (
    select crm_private.warehouse_demand_sku_v1(s.sku) sku,max(s.product) product,
      case when count(s.qty_avail)=count(*) then greatest(0,sum(s.qty_avail)) end available,
      case when count(s.qty_onhand)=count(*) then sum(s.qty_onhand) end onhand
    from public.stock_balances s where s.warehouse='Витебск' and s.report_date=vitebsk_date group by 1
  ), daily as materialized (
    select distinct on (h.report_day) h.report_day,h.id
    from public.crm_daily_sales_runs_v4 h
    where h.branch='Витебск' and h.report_day>=local_today-7 and h.report_day<local_today
    order by h.report_day,h.source_message_at desc,h.id desc
  ), weekly as (
    select crm_private.warehouse_demand_sku_v1(h.sku) sku,max(h.product) product,sum(h.qty) sales_week
    from daily d join public.crm_daily_sales_rows_v4 h on h.run_id=d.id
    where h.qty>0 and crm_private.warehouse_demand_sku_v1(h.sku)<>'' group by 1
  ), demand as materialized (
    select *,triovist+field demand_total from crm_private.warehouse_demand_totals_v1()
  ), catalog as materialized (
    select p.sku,p.product,
      case split_part(p.sku,'/',1)
        when '71' then 'Расходные материалы' when '73' then 'Ручной инструмент'
        when '76' then 'Лампы' when '900' then 'Распродажа' when '901' then 'Прочее'
        else p.category end category,p.subgroup
    from crm_private.warehouse_price_catalog_v1() p
  ), sku_set as (
    select sku from supplier union select sku from vitebsk union select sku from demand
    union select sku from weekly
    union select sku from catalog where split_part(sku,'/',1)=any(excluded_groups)
  ), sales as (
    select k.sku,coalesce(p.category,split_part(k.sku,'/',1)) category,
      coalesce(p.subgroup,regexp_replace(k.sku,'^([0-9]+/[0-9]+).*','\1')) subgroup,
      sum(h.revenue) revenue
    from public.purchase_history h
    join sku_set k on k.sku=crm_private.warehouse_demand_sku_v1(h.sku)
    left join catalog p on p.sku=k.sku
    where h.month>=month_start-interval '2 months' and h.month<month_start+interval '1 month'
    group by 1,2,3 having sum(h.revenue)>0
  ), ranked as (
    select sku,sum(revenue) over(partition by category,subgroup) subgroup_revenue,
      coalesce(sum(revenue) over(partition by category,subgroup order by revenue desc,sku
        rows between unbounded preceding and 1 preceding),0) prior_revenue
    from sales
  ), inputs as (
    select k.sku,coalesce(p.product,nullif(c.product,''),v.product,w.product,k.sku) product,p.category,p.subgroup,
      c.source_stock,c.source_nearby,c.source_total,c.chekhov,c.box,v.available vitebsk,v.onhand vitebsk_onhand,
      coalesce(d.triovist,0) triovist,coalesce(d.field,0) field,coalesce(d.demand_total,0) demand_total,
      case when (select count(*) from daily)=7 or w.sales_week is not null then coalesce(w.sales_week,0) end sales_week,
      k.sku=any(excess_skus) excess,split_part(k.sku,'/',1)=any(excluded_groups) excluded,
      case when r.sku is null then null
           when r.prior_revenue<0.80*r.subgroup_revenue then 'A'
           when r.prior_revenue<0.95*r.subgroup_revenue then 'B' else 'C' end abc
    from sku_set k left join supplier c using(sku) left join vitebsk v using(sku)
    left join demand d using(sku) left join weekly w using(sku)
    left join catalog p using(sku) left join ranked r using(sku)
    where k.sku<>''
  ), expected as (
    select i.*,greatest(i.demand_total,coalesce(i.sales_week,0)) demand_base,
      case when i.excluded or i.excess or greatest(i.demand_total,coalesce(i.sales_week,0))=0 then 0
           when i.vitebsk is not null then greatest(0,ceil(greatest(i.demand_total,coalesce(i.sales_week,0))-i.vitebsk))
      end recommended
    from inputs i
  ), rows as materialized (
    select e.*,case when e.recommended=0 then 0
      when e.recommended is not null and e.chekhov is not null and e.box>0 and trunc(e.box)=e.box then
        least(ceil(e.recommended/e.box),floor(greatest(e.chekhov,0)/e.box))*e.box
      end autoorder
    from expected e
  )
  select jsonb_build_object(
    'schema_version',2,'chekhov_date',chekhov_date,'vitebsk_date',vitebsk_date,
    'abc_start',to_char(month_start-interval '2 months','YYYY-MM'),'abc_month',to_char(month_start,'YYYY-MM'),
    'week_from',local_today-7,'week_to',local_today-1,'week_days',(select count(*) from daily),
    'excess_ready',excess_ready,'excluded_groups',excluded_groups,
    'sources_fresh',coalesce(local_today-chekhov_date between 0 and 7 and local_today-vitebsk_date between 0 and 2
      and excess_ready and (select count(*) from daily)=7,false),
    'totals',jsonb_build_object(
      'demand_total',coalesce((select sum(r.demand_total) from rows r),0),
      'sales_week',coalesce((select sum(r.sales_week) from rows r),0),
      'autoorder',coalesce((select sum(r.autoorder) from rows r),0),
      'order_skus',(select count(*) from rows r where r.autoorder>0)),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.category nulls last,r.subgroup nulls last,r.sku) from rows r),'[]'::jsonb),
    'missing_chekhov',coalesce((select jsonb_agg(to_jsonb(r) order by r.sku)
      from rows r where r.demand_base>0 and r.chekhov is null and not r.excluded),'[]'::jsonb),
    'excluded_demand',coalesce((select jsonb_agg(to_jsonb(r) order by r.sku)
      from rows r where r.demand_base>0 and (r.excluded or r.excess)),'[]'::jsonb),
    'demand_version',(
      select md5(coalesce(string_agg(i.batch_id::text||':'||i.sku||':'||i.qty::text,
        ',' order by i.batch_id,i.sku),''))
      from crm_private.warehouse_demand_open_lines_v1() i)
  ) into projection;
  return projection||jsonb_build_object('fingerprint',md5(projection::text));
end;
$$;

create or replace function public.warehouse_demand_last_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  approval crm_private.warehouse_demand_orders_v1;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select * into approval from crm_private.warehouse_demand_orders_v1
  where kind='autoorder' order by approved_at desc,id desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
end;
$$;

create or replace function public.warehouse_demand_export_order_v1(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
  approved crm_private.warehouse_demand_orders_v1;
  current_order jsonb;
begin
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  select * into approved from crm_private.warehouse_demand_orders_v1 where id=p_order_id and kind='autoorder';
  if not found then raise exception 'Согласованный заказ не найден' using errcode='22023'; end if;
  if approved.exported_at is null then
    current_order := public.warehouse_demand_order_v1();
    if current_order->>'fingerprint' is distinct from approved.fingerprint
        or not coalesce((current_order->>'sources_fresh')::boolean,false) then
      raise exception 'Данные изменились. Сформируйте и согласуйте заказ заново.' using errcode='22023';
    end if;
    insert into crm_private.warehouse_demand_order_lines_v1(order_id,batch_id,sku,qty,ordered_qty,outcome)
    with planned as (
      select * from jsonb_to_recordset(approved.snapshot->'rows')
        r(sku text,autoorder numeric,vitebsk numeric,excluded boolean,excess boolean)
    ), allocated as (
      select l.batch_id,l.sku,l.qty,p.excluded,p.excess,
        coalesce(p.vitebsk,0)::bigint in_stock,coalesce(p.autoorder,0)::bigint order_qty,
        coalesce(sum(l.qty) over(partition by l.sku order by b.created_at,b.id
          rows between unbounded preceding and 1 preceding),0) prior_qty
      from crm_private.warehouse_demand_open_lines_v1() l
      join crm_private.warehouse_demand_batches_v1 b on b.id=l.batch_id join planned p on p.sku=l.sku
    ), resolved as (
      select a.*,least(a.qty,greatest(a.in_stock-a.prior_qty,0)) local_qty,
        greatest(0,least(a.qty+ a.prior_qty,a.in_stock+a.order_qty)-greatest(a.prior_qty,a.in_stock)) from_order
      from allocated a
    )
    select approved.id,batch_id,sku,qty,from_order::integer,
      case when excluded then 'excluded' when excess then 'excess'
           when local_qty+from_order<qty then 'shortfall'
           when from_order>0 then 'ordered' else 'covered' end
    from resolved;
    update crm_private.warehouse_demand_orders_v1 set exported_at=now(),exported_by=actor.id
    where id=approved.id returning * into approved;
  end if;
  return jsonb_build_object('id',approved.id,'exported_at',approved.exported_at,
    'archived_qty',(select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 where order_id=approved.id));
end;
$$;

create function public.warehouse_demand_archive_v2(
  p_channel text,p_manager text default '',p_client text default '',p_query text default '',
  p_from date default null,p_to date default null,p_outcome text default '',p_offset integer default 0
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users;
begin
  if p_channel is null or p_channel not in ('triovist','field') then
    raise exception 'Выберите канал потребности' using errcode='22023';
  end if;
  actor := crm_private.warehouse_demand_actor_v1(p_channel);
  return (
    select coalesce(jsonb_agg(to_jsonb(item) order by item.exported_at desc,item.order_id desc,item.batch_id,item.sku),'[]'::jsonb)
    from (
      select ord.id order_id,b.id batch_id,b.actor_name,b.client_label,b.created_at,ord.exported_at,
        l.sku,l.qty,coalesce(l.ordered_qty,l.qty) ordered_qty,l.outcome,r.product,ord.snapshot->>'file_label' file_label
      from crm_private.warehouse_demand_order_lines_v1 l
      join crm_private.warehouse_demand_batches_v1 b on b.id=l.batch_id
      join crm_private.warehouse_demand_orders_v1 ord on ord.id=l.order_id
      left join lateral (
        select q.product from jsonb_to_recordset(ord.snapshot->'rows') q(sku text,product text)
        where q.sku=l.sku limit 1
      ) r on true
      where b.channel=p_channel and (b.actor_id=actor.id or actor.role='boss')
        and (p_from is null or ord.exported_at >= (p_from::timestamp at time zone 'Europe/Minsk'))
        and (p_to is null or ord.exported_at < ((p_to+1)::timestamp at time zone 'Europe/Minsk'))
        and (coalesce(p_outcome,'')='' or l.outcome=p_outcome)
        and b.actor_name ilike '%'||left(btrim(coalesce(p_manager,'')),150)||'%'
        and coalesce(b.client_label,'') ilike '%'||left(btrim(coalesce(p_client,'')),150)||'%'
        and concat_ws(' ',l.sku,r.product,ord.id::text,ord.snapshot->>'file_label')
          ilike '%'||left(btrim(coalesce(p_query,'')),100)||'%'
      order by ord.exported_at desc,ord.id desc,b.id,l.sku
      limit 51 offset greatest(0,coalesce(p_offset,0))
    ) item
  );
end;
$$;
revoke all on function public.warehouse_demand_archive_v2(text,text,text,text,date,date,text,integer) from public,anon;
grant execute on function public.warehouse_demand_archive_v2(text,text,text,text,date,date,text,integer) to authenticated;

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
    select id, actor_name, client_label, created_at, cancelled_at, remaining.qty as remaining_qty,
      remaining.items as remaining_items,
      (select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 i where i.batch_id=b.id) as archived_qty,
      jsonb_array_length(rows) as sku_count,
      (select sum(qty) from jsonb_to_recordset(rows) as lines(qty integer)) as qty
    from crm_private.warehouse_demand_batches_v1 b
    cross join lateral (
      select coalesce(sum(i.qty),0) qty,
        coalesce(jsonb_agg(jsonb_build_object('sku',i.sku,'qty',i.qty) order by i.sku),'[]'::jsonb) items
      from crm_private.warehouse_demand_open_lines_v1(p_channel) i where i.batch_id=b.id
    ) remaining
    where channel = p_channel and (actor_id = actor.id or actor.role = 'boss')
      and (remaining.qty>0 or cancelled_at is not null)
    order by created_at desc, id desc
    limit 50
  ) b;
  return jsonb_build_object('rows',coalesce(totals,'[]'::jsonb),'batches',coalesce(batches,'[]'::jsonb));
end;
$$;
