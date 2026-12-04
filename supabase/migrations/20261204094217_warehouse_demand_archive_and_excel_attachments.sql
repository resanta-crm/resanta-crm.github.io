-- Record the customer at request time and retain immutable requests after they enter an order.
alter table crm_private.warehouse_demand_batches_v1
  add column client_id uuid references public.clients(id) on delete set null,
  add column client_label text;
create index warehouse_demand_client_v1
  on crm_private.warehouse_demand_batches_v1(client_id) where client_id is not null;

alter table crm_private.warehouse_demand_orders_v1
  add column exported_at timestamptz,
  add column exported_by uuid;

create table crm_private.warehouse_demand_order_lines_v1 (
  order_id uuid not null references crm_private.warehouse_demand_orders_v1(id),
  batch_id uuid not null references crm_private.warehouse_demand_batches_v1(id),
  sku text not null,
  qty integer not null check (qty > 0),
  primary key (order_id, batch_id, sku)
);
alter table crm_private.warehouse_demand_order_lines_v1 enable row level security;
revoke all on crm_private.warehouse_demand_order_lines_v1 from public, anon, authenticated;
create index warehouse_demand_order_line_batch_v1
  on crm_private.warehouse_demand_order_lines_v1(batch_id, sku);

create function crm_private.warehouse_demand_field_clients_v1(p_actor public.users)
returns table(id uuid, label text)
language sql stable set search_path = '' as $$
  select c.id, concat_ws(' · ', nullif(btrim(c.name),''), nullif(btrim(c.tt_name),''),
    nullif(btrim(c.city),''), nullif(btrim(c.address),''))
  from public.clients c
  where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
    and nullif(btrim(c.name),'') is not null
    and exists (
      select 1 from public.users u
      where u.role = 'manager' and lower(u.email) in
        ('shkyran_tg@resanta.ru','achinovich_e@resanta.ru','rudnev_a@resanta.ru')
        and (p_actor.role = 'boss' or u.id = p_actor.id)
        and (c.manager_id = u.id or
          (c.manager_id is null and lower(btrim(c.manager_name)) = lower(btrim(u.name))))
    );
$$;
revoke all on function crm_private.warehouse_demand_field_clients_v1(public.users)
  from public, anon, authenticated;

create function public.warehouse_demand_clients_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('field');
begin
  return (select coalesce(jsonb_agg(to_jsonb(c) order by lower(c.label), c.id),'[]'::jsonb)
    from crm_private.warehouse_demand_field_clients_v1(actor) c);
end;
$$;
revoke all on function public.warehouse_demand_clients_v1() from public, anon;
grant execute on function public.warehouse_demand_clients_v1() to authenticated;

create function crm_private.warehouse_demand_open_lines_v1(p_channel text default null)
returns table(batch_id uuid, sku text, qty integer)
language sql stable set search_path = '' as $$
  select b.id, i.sku, i.qty - coalesce(used.qty,0)::integer
  from crm_private.warehouse_demand_batches_v1 b
  cross join lateral jsonb_to_recordset(b.rows) i(sku text,qty integer)
  left join lateral (
    select sum(l.qty) qty from crm_private.warehouse_demand_order_lines_v1 l
    where l.batch_id=b.id and l.sku=i.sku
  ) used on true
  where b.cancelled_at is null and (p_channel is null or b.channel=p_channel)
    and i.qty > coalesce(used.qty,0);
$$;
revoke all on function crm_private.warehouse_demand_open_lines_v1(text) from public, anon, authenticated;

create or replace function crm_private.warehouse_demand_totals_v1(p_channel text default null)
returns table (sku text, triovist bigint, field bigint)
language sql stable set search_path = '' as $$
  select i.sku, coalesce(sum(i.qty) filter (where b.channel='triovist'),0)::bigint,
    coalesce(sum(i.qty) filter (where b.channel='field'),0)::bigint
  from crm_private.warehouse_demand_open_lines_v1(p_channel) i
  join crm_private.warehouse_demand_batches_v1 b on b.id=i.batch_id
  group by i.sku;
$$;

-- Support attachments use the same private bucket and ticket-based authorization.
update storage.buckets
set allowed_mime_types = array(
  select distinct mime from unnest(allowed_mime_types || array[
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]) mime order by mime
)
where id = 'crm-support-v1';

create function public.crm_control_sales_summary_v2(p_month text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  summary jsonb;
  import_fact jsonb;
begin
  summary := public.crm_control_sales_summary_v1(p_month);
  select jsonb_build_object('sent_at', s.source_message_at, 'imported_at', s.last_success_at,
    'checked_at', s.last_check_at, 'status', s.status)
  into import_fact from public.crm_import_status s
  where s.source='sales' and s.report_period=p_month;
  return summary || jsonb_build_object('import_fact', import_fact);
end;
$$;
revoke all on function public.crm_control_sales_summary_v2(text) from public, anon;
grant execute on function public.crm_control_sales_summary_v2(text) to authenticated;

create function public.warehouse_demand_add_v2(p_channel text, p_request_id uuid, p_rows jsonb, p_client_id uuid default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users;
  clean_rows jsonb;
  existing crm_private.warehouse_demand_batches_v1;
  unknown_sku text;
  customer text;
begin
  if p_channel is null or p_channel not in ('triovist','field') then
    raise exception 'Выберите канал потребности' using errcode = '22023';
  end if;
  actor := crm_private.warehouse_demand_actor_v1(p_channel);
  if p_request_id is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Укажите артикулы и количество' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 3000 or exists (
    select 1 from jsonb_to_recordset(p_rows) as row(sku text,qty numeric)
    where crm_private.warehouse_demand_sku_v1(row.sku) !~ '^[[:alnum:]][[:alnum:]./_-]{0,47}$'
       or row.sku is null or row.qty is null or row.qty not between 1 and 100000
       or row.qty <> trunc(row.qty)
  ) then
    raise exception 'Укажите корректные артикулы и целое количество от 1 до 100000' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_build_object('sku', sku, 'qty', qty) order by sku) into clean_rows
  from (
    select crm_private.warehouse_demand_sku_v1(sku) sku,sum(qty)::integer qty
    from jsonb_to_recordset(p_rows) as row(sku text,qty numeric)
    group by 1
  ) grouped;

  select * into existing from crm_private.warehouse_demand_batches_v1 where id = p_request_id;
  if found then
    if existing.actor_id = actor.id and existing.channel = p_channel and existing.rows = clean_rows
      and existing.client_id is not distinct from p_client_id then
      return existing.id;
    end if;
    raise exception 'Этот номер уже использован для другой записи' using errcode = '22023';
  end if;

  if p_channel='field' then
    select c.label into customer from crm_private.warehouse_demand_field_clients_v1(actor) c
    where c.id=p_client_id;
    if not found then
      raise exception 'Выберите доступного клиента для потребности' using errcode='22023';
    end if;
  elsif p_client_id is not null then
    raise exception 'Клиент указывается только для торговых представителей' using errcode='22023';
  end if;

  with catalog as (
    select crm_private.warehouse_demand_sku_v1(sku) sku from public.price_list
    union
    select crm_private.warehouse_demand_sku_v1(sku) from public.triovist_chekhov_stock
    union
    select crm_private.warehouse_demand_sku_v1(sku) from public.stock_balances where warehouse = 'Витебск'
  )
  select line.sku into unknown_sku
  from jsonb_to_recordset(clean_rows) as line(sku text)
  left join catalog using (sku)
  where catalog.sku is null
  limit 1;
  if unknown_sku is not null then
    raise exception 'Артикул % не найден в прайсе или складских остатках', unknown_sku using errcode = '22023';
  end if;

  insert into crm_private.warehouse_demand_batches_v1(id,channel,actor_id,actor_name,rows,client_id,client_label)
  values (p_request_id,p_channel,actor.id,coalesce(nullif(actor.name,''),actor.email),clean_rows,p_client_id,customer)
  on conflict (id) do nothing;
  select * into existing from crm_private.warehouse_demand_batches_v1 where id = p_request_id;
  if existing.actor_id is distinct from actor.id or existing.channel is distinct from p_channel
     or existing.rows is distinct from clean_rows or existing.client_id is distinct from p_client_id then
    raise exception 'Этот номер уже использован для другой записи' using errcode = '22023';
  end if;
  return existing.id;
end;
$$;
revoke all on function public.warehouse_demand_add_v2(text,uuid,jsonb,uuid) from public, anon;
grant execute on function public.warehouse_demand_add_v2(text,uuid,jsonb,uuid) to authenticated;

create or replace function public.warehouse_demand_add_v1(p_channel text,p_request_id uuid,p_rows jsonb)
returns uuid language sql volatile set search_path = '' as $$
  select public.warehouse_demand_add_v2(p_channel,p_request_id,p_rows,null);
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
  -- A replacement request with the same SKU and quantity must invalidate the preview.
  projection := projection || jsonb_build_object('demand_version',(
    select md5(coalesce(string_agg(i.batch_id::text || ':' || i.sku || ':' || i.qty::text,
      ',' order by i.batch_id,i.sku),''))
    from crm_private.warehouse_demand_open_lines_v1() i
  ));
  return projection || jsonb_build_object('fingerprint',md5(projection::text));
end;
$$;

create or replace function public.warehouse_demand_cancel_v1(p_channel text,p_batch_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users;
begin
  if p_channel is null or p_channel not in ('triovist','field') then
    raise exception 'Выберите канал потребности' using errcode = '22023';
  end if;
  actor := crm_private.warehouse_demand_actor_v1(p_channel);
  -- Serialize cancellation and export so only the uncommitted remainder is cancelled.
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  update crm_private.warehouse_demand_batches_v1 b set cancelled_at=now()
  where b.id=p_batch_id and b.channel=p_channel and (b.actor_id=actor.id or actor.role='boss')
    and exists (select 1 from crm_private.warehouse_demand_open_lines_v1(p_channel) l where l.batch_id=b.id);
  if not found then
    raise exception 'Нет доступного остатка заявки для отмены' using errcode = '22023';
  end if;
end;
$$;

create function public.warehouse_demand_export_order_v1(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
  approved crm_private.warehouse_demand_orders_v1;
  current_order jsonb;
begin
  -- Ensures that two final exports cannot consume the same request units.
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  select * into approved from crm_private.warehouse_demand_orders_v1 where id=p_order_id;
  if not found then
    raise exception 'Согласованный заказ не найден' using errcode='22023';
  end if;
  if approved.exported_at is null then
    current_order := public.warehouse_demand_order_v1();
    if current_order->>'fingerprint' is distinct from approved.fingerprint
        or not coalesce((current_order->>'sources_fresh')::boolean,false) then
      raise exception 'Остатки или заявки изменились. Сформируйте и согласуйте заказ заново.' using errcode='22023';
    end if;
    insert into crm_private.warehouse_demand_order_lines_v1(order_id,batch_id,sku,qty)
    with ordered as (
      select row.sku,row.autoorder::bigint qty
      from jsonb_to_recordset(approved.snapshot->'rows') row(sku text,autoorder numeric)
      where row.autoorder>0
    ), allocated as (
      select open.batch_id,open.sku,open.qty,ordered.qty ordered_qty,
        coalesce(sum(open.qty) over (
          partition by open.sku order by batch.created_at,batch.id
          rows between unbounded preceding and 1 preceding
        ),0) prior_qty
      from crm_private.warehouse_demand_open_lines_v1() open
      join crm_private.warehouse_demand_batches_v1 batch on batch.id=open.batch_id
      join ordered on ordered.sku=open.sku
    )
    select approved.id,batch_id,sku,least(qty,ordered_qty-prior_qty)::integer
    from allocated where ordered_qty>prior_qty;

    update crm_private.warehouse_demand_orders_v1 set exported_at=now(),exported_by=actor.id
    where id=approved.id returning * into approved;
  end if;
  return jsonb_build_object('id',approved.id,'exported_at',approved.exported_at,
    'archived_qty',(select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 where order_id=approved.id));
end;
$$;
revoke all on function public.warehouse_demand_export_order_v1(uuid) from public, anon;
grant execute on function public.warehouse_demand_export_order_v1(uuid) to authenticated;

create function public.warehouse_demand_archive_v1(
  p_channel text,p_manager text default '',p_client text default '',p_query text default '',p_offset integer default 0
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
      select ord.id order_id,b.id batch_id,b.actor_name,b.client_label,b.created_at,ord.exported_at,l.sku,l.qty,
        (select r.product from jsonb_to_recordset(ord.snapshot->'rows') r(sku text,product text)
          where r.sku=l.sku limit 1) product
      from crm_private.warehouse_demand_order_lines_v1 l
      join crm_private.warehouse_demand_batches_v1 b on b.id=l.batch_id
      join crm_private.warehouse_demand_orders_v1 ord on ord.id=l.order_id
      where b.channel=p_channel and (b.actor_id=actor.id or actor.role='boss')
        and b.actor_name ilike '%' || left(btrim(coalesce(p_manager,'')),150) || '%'
        and coalesce(b.client_label,'') ilike '%' || left(btrim(coalesce(p_client,'')),150) || '%'
        and (l.sku ilike '%' || left(btrim(coalesce(p_query,'')),100) || '%'
          or ord.id::text ilike '%' || left(btrim(coalesce(p_query,'')),100) || '%')
      order by ord.exported_at desc,ord.id desc,b.id,l.sku
      limit 51 offset greatest(0,coalesce(p_offset,0))
    ) item
  );
end;
$$;
revoke all on function public.warehouse_demand_archive_v1(text,text,text,text,integer) from public, anon;
grant execute on function public.warehouse_demand_archive_v1(text,text,text,text,integer) to authenticated;
