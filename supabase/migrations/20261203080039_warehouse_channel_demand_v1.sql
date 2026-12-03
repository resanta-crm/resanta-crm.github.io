create table crm_private.warehouse_demand_batches_v1 (
  id uuid primary key,
  channel text not null check (channel in ('triovist','field')),
  actor_id uuid not null,
  actor_name text not null,
  rows jsonb not null check (jsonb_typeof(rows) = 'array'),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz
);
create index warehouse_demand_active_channel_v1
  on crm_private.warehouse_demand_batches_v1 (channel, created_at desc)
  where cancelled_at is null;
alter table crm_private.warehouse_demand_batches_v1 enable row level security;
revoke all on crm_private.warehouse_demand_batches_v1 from public, anon, authenticated;

create table crm_private.warehouse_demand_orders_v1 (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  snapshot jsonb not null,
  approved_at timestamptz not null default now(),
  approved_by uuid not null
);
alter table crm_private.warehouse_demand_orders_v1 enable row level security;
revoke all on crm_private.warehouse_demand_orders_v1 from public, anon, authenticated;

create function crm_private.warehouse_demand_actor_v1(p_channel text)
returns public.users language plpgsql stable security definer set search_path = '' as $$
declare
  actor public.users;
begin
  select * into actor from public.users u where u.id = auth.uid();
  if actor.id is null or actor.role = 'auditor_pending' then
    raise exception 'Войдите в CRM' using errcode = '42501';
  end if;
  if (
    p_channel = 'stock'
    or (p_channel in ('field','triovist','order') and actor.role = 'boss')
    or (p_channel = 'triovist' and actor.role = 'manager' and actor.access_scope = 'triovist')
    or (p_channel = 'field' and actor.role = 'manager' and lower(actor.email) in
       ('shkyran_tg@resanta.ru','achinovich_e@resanta.ru','rudnev_a@resanta.ru'))
  ) is not true then
    raise exception 'Нет доступа к этой вкладке склада' using errcode = '42501';
  end if;
  return actor;
end;
$$;
revoke all on function crm_private.warehouse_demand_actor_v1(text) from public, anon, authenticated;

create function crm_private.warehouse_demand_sku_v1(p_value text)
returns text language sql immutable strict set search_path = '' as $$
  select lower(regexp_replace(btrim(ltrim(btrim(p_value), '''')), '[[:space:]]*/[[:space:]]*', '/', 'g'));
$$;
revoke all on function crm_private.warehouse_demand_sku_v1(text) from public, anon, authenticated;

create function crm_private.warehouse_demand_totals_v1(p_channel text default null)
returns table (sku text, triovist bigint, field bigint)
language sql stable set search_path = '' as $$
  select item.sku,
    coalesce(sum(item.qty) filter (where batch.channel = 'triovist'), 0)::bigint,
    coalesce(sum(item.qty) filter (where batch.channel = 'field'), 0)::bigint
  from crm_private.warehouse_demand_batches_v1 batch
  cross join lateral jsonb_to_recordset(batch.rows) as item(sku text, qty integer)
  where batch.cancelled_at is null and (p_channel is null or batch.channel = p_channel)
  group by item.sku;
$$;
revoke all on function crm_private.warehouse_demand_totals_v1(text) from public, anon, authenticated;

create function public.warehouse_demand_stock_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  snapshot date;
  result jsonb;
begin
  perform crm_private.warehouse_demand_actor_v1('stock');
  select max(snapshot_date) into snapshot from public.triovist_chekhov_stock;
  select jsonb_agg(jsonb_build_object(
    'sku', sku, 'product', product, 'qty', qty_stock, 'box_qty', box_qty
  ) order by sku) into result
  from public.triovist_chekhov_stock
  where snapshot_date = snapshot;
  return jsonb_build_object('date',snapshot,'rows',coalesce(result,'[]'::jsonb));
end;
$$;
revoke all on function public.warehouse_demand_stock_v1() from public, anon;
grant execute on function public.warehouse_demand_stock_v1() to authenticated;

create function public.warehouse_demand_read_v1(p_channel text)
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
    'sku', sku, 'qty', case p_channel when 'triovist' then triovist else field end
  ) order by sku) into totals
  from crm_private.warehouse_demand_totals_v1(p_channel);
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
revoke all on function public.warehouse_demand_read_v1(text) from public, anon;
grant execute on function public.warehouse_demand_read_v1(text) to authenticated;

create function public.warehouse_demand_add_v1(p_channel text, p_request_id uuid, p_rows jsonb)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users;
  clean_rows jsonb;
  existing crm_private.warehouse_demand_batches_v1;
  unknown_sku text;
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
    if existing.actor_id = actor.id and existing.channel = p_channel and existing.rows = clean_rows then
      return existing.id;
    end if;
    raise exception 'Этот номер уже использован для другой записи' using errcode = '22023';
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

  insert into crm_private.warehouse_demand_batches_v1(id,channel,actor_id,actor_name,rows)
  values (p_request_id,p_channel,actor.id,coalesce(nullif(actor.name,''),actor.email),clean_rows)
  on conflict (id) do nothing;
  select * into existing from crm_private.warehouse_demand_batches_v1 where id = p_request_id;
  if existing.actor_id is distinct from actor.id or existing.channel is distinct from p_channel
     or existing.rows is distinct from clean_rows then
    raise exception 'Этот номер уже использован для другой записи' using errcode = '22023';
  end if;
  return existing.id;
end;
$$;
revoke all on function public.warehouse_demand_add_v1(text,uuid,jsonb) from public, anon;
grant execute on function public.warehouse_demand_add_v1(text,uuid,jsonb) to authenticated;

create function public.warehouse_demand_cancel_v1(p_channel text,p_batch_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users;
begin
  if p_channel is null or p_channel not in ('triovist','field') then
    raise exception 'Выберите канал потребности' using errcode = '22023';
  end if;
  actor := crm_private.warehouse_demand_actor_v1(p_channel);
  update crm_private.warehouse_demand_batches_v1
    set cancelled_at = coalesce(cancelled_at,now())
    where id = p_batch_id and channel = p_channel and (actor_id = actor.id or actor.role = 'boss');
  if not found then
    raise exception 'Запись недоступна' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.warehouse_demand_cancel_v1(text,uuid) from public, anon;
grant execute on function public.warehouse_demand_cancel_v1(text,uuid) to authenticated;

create function public.warehouse_demand_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  chekhov_date date;
  vitebsk_date date;
  abc_data jsonb;
  projection jsonb;
  local_today date := timezone('Europe/Minsk',now())::date;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select max(snapshot_date) into chekhov_date from public.triovist_chekhov_stock;
  select max(report_date) into vitebsk_date from public.stock_balances where warehouse = 'Витебск';
  abc_data := public.warehouse_control_abc_classes_v1(local_today);
  with chekhov as (
    select crm_private.warehouse_demand_sku_v1(sku) sku,max(product) product,
      greatest(0,sum(qty_stock)) qty,case when count(distinct box_qty) = 1 then min(box_qty) end box
    from public.triovist_chekhov_stock where snapshot_date = chekhov_date group by 1
  ), vitebsk as (
    select crm_private.warehouse_demand_sku_v1(sku) sku,max(product) product,
      case when count(qty_avail) = count(*) then greatest(0,sum(qty_avail)) end available
    from public.stock_balances where warehouse = 'Витебск' and report_date = vitebsk_date group by 1
  ), inputs as (
    select c.sku,coalesce(nullif(c.product,''),v.product) product,c.qty chekhov,c.box,
      v.available vitebsk,coalesce(d.triovist,0) triovist,coalesce(d.field,0) field
    from chekhov c left join vitebsk v using (sku)
    left join crm_private.warehouse_demand_totals_v1() d using (sku)
  ), expected as (
    select i.*, case when i.triovist+i.field=0 then 0
      when i.vitebsk is not null then greatest(0,ceil(i.triovist+i.field-i.vitebsk)) end recommended
    from inputs i
  ), rows as (
    select e.*,case when e.recommended=0 then 0
      when e.recommended is not null and e.box>0 and trunc(e.box)=e.box then
        least(ceil(e.recommended/e.box),floor(e.chekhov/e.box))*e.box
      end as autoorder,abc_data->'classes'->>e.sku as abc
    from expected e
  )
  select jsonb_build_object(
    'chekhov_date',chekhov_date,'vitebsk_date',vitebsk_date,'abc_month',abc_data->>'month',
    'sources_fresh',coalesce(local_today-chekhov_date between 0 and 7
                    and local_today-vitebsk_date between 0 and 2,false),
    'rows',coalesce((select jsonb_agg(to_jsonb(r) order by r.sku) from rows r),'[]'::jsonb),
    'missing_chekhov',coalesce((select jsonb_agg(to_jsonb(d) order by d.sku)
      from crm_private.warehouse_demand_totals_v1() d
      where not exists (select 1 from chekhov c where c.sku=d.sku)),'[]'::jsonb)
  ) into projection;
  return projection || jsonb_build_object('fingerprint',md5(projection::text));
end;
$$;
revoke all on function public.warehouse_demand_order_v1() from public, anon;
grant execute on function public.warehouse_demand_order_v1() to authenticated;

create function public.warehouse_demand_approve_v1(p_fingerprint text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users;
  result jsonb;
  approval crm_private.warehouse_demand_orders_v1;
begin
  actor := crm_private.warehouse_demand_actor_v1('order');
  select * into approval from crm_private.warehouse_demand_orders_v1 where fingerprint = p_fingerprint;
  if found then
    return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at);
  end if;
  result := public.warehouse_demand_order_v1();
  if result->>'fingerprint' is distinct from p_fingerprint then
    raise exception 'Остатки или потребность изменились. Сформируйте автозаказ заново.' using errcode = '22023';
  end if;
  if not (result->>'sources_fresh')::boolean then
    raise exception 'Для согласования обновите остатки Чехова и Витебска.' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_to_recordset(result->'rows') as r(autoorder numeric) where r.autoorder>0) then
    raise exception 'Нет позиций для согласования' using errcode = '22023';
  end if;
  insert into crm_private.warehouse_demand_orders_v1(fingerprint,snapshot,approved_by)
  values(p_fingerprint,result,actor.id)
  on conflict(fingerprint) do nothing;
  select * into approval from crm_private.warehouse_demand_orders_v1 where fingerprint = p_fingerprint;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at);
end;
$$;
revoke all on function public.warehouse_demand_approve_v1(text) from public, anon;
grant execute on function public.warehouse_demand_approve_v1(text) to authenticated;

create function public.warehouse_demand_last_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  approval crm_private.warehouse_demand_orders_v1;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select * into approval from crm_private.warehouse_demand_orders_v1 order by approved_at desc,id desc limit 1;
  if not found then return null; end if;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
end;
$$;
revoke all on function public.warehouse_demand_last_order_v1() from public, anon;
grant execute on function public.warehouse_demand_last_order_v1() to authenticated;
