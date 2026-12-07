-- A restored calculation keeps its original evidence but does not consume any request.
alter table crm_private.warehouse_demand_orders_v1 add column restored_at timestamptz;

create or replace function crm_private.warehouse_demand_open_lines_v1(p_channel text default null)
returns table(batch_id uuid, sku text, qty integer)
language sql stable set search_path = '' as $$
  select b.id, i.sku, i.qty - coalesce(used.qty,0)::integer
  from crm_private.warehouse_demand_batches_v1 b
  cross join lateral jsonb_to_recordset(b.rows) i(sku text,qty integer)
  left join lateral (
    select sum(l.qty) qty from crm_private.warehouse_demand_order_lines_v1 l
    join crm_private.warehouse_demand_orders_v1 o on o.id=l.order_id
    where l.batch_id=b.id and l.sku=i.sku and o.restored_at is null
  ) used on true
  where b.cancelled_at is null and (p_channel is null or b.channel=p_channel)
    and i.qty > coalesce(used.qty,0);
$$;

create or replace function public.warehouse_demand_archive_v1(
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
      where ord.restored_at is null and b.channel=p_channel and (b.actor_id=actor.id or actor.role='boss')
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

create or replace function public.warehouse_demand_archive_v2(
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
      where ord.restored_at is null and b.channel=p_channel and (b.actor_id=actor.id or actor.role='boss')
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
      (select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 i join crm_private.warehouse_demand_orders_v1 o on o.id=i.order_id where i.batch_id=b.id and o.restored_at is null) as archived_qty,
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
