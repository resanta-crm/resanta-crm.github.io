-- Downloaded orders consume only the requests captured when the order was saved.
alter table crm_private.warehouse_demand_orders_v1
  add column deleted_at timestamptz,
  add column deleted_by uuid;

create function public.warehouse_demand_delete_order_v1(p_order_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
begin
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  update crm_private.warehouse_demand_orders_v1
  set deleted_at=coalesce(deleted_at,now()),deleted_by=coalesce(deleted_by,actor.id),
    restored_at=case when exported_at is null then coalesce(restored_at,now()) else restored_at end,
    fingerprint=md5('deleted:'||id::text)
  where id=p_order_id and kind='autoorder';
  if not found then raise exception 'Заказ не найден' using errcode='22023';end if;
end;
$$;
revoke all on function public.warehouse_demand_delete_order_v1(uuid) from public,anon;
grant execute on function public.warehouse_demand_delete_order_v1(uuid) to authenticated;

create function public.warehouse_demand_orders_v2(p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  return (select coalesce(jsonb_agg(to_jsonb(o) order by o.approved_at desc,o.id desc),'[]'::jsonb) from (
    select id,approved_at,exported_at,kind,snapshot->'totals' totals,snapshot->>'file_label' file_label
    from crm_private.warehouse_demand_orders_v1
    where deleted_at is null and restored_at is null
    order by approved_at desc,id desc limit 26 offset greatest(coalesce(p_offset,0),0)
  ) o);
end;
$$;
revoke all on function public.warehouse_demand_orders_v2(integer) from public,anon;
grant execute on function public.warehouse_demand_orders_v2(integer) to authenticated;

create function public.warehouse_demand_saved_order_v1(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  return (select jsonb_build_object('id',id,'approved_at',approved_at,'exported_at',exported_at,'snapshot',snapshot)
    from crm_private.warehouse_demand_orders_v1 where id=p_order_id and kind='autoorder'
    and deleted_at is null and restored_at is null);
end;
$$;
revoke all on function public.warehouse_demand_saved_order_v1(uuid) from public,anon;
grant execute on function public.warehouse_demand_saved_order_v1(uuid) to authenticated;

create or replace function public.warehouse_demand_last_order_v1()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  approval crm_private.warehouse_demand_orders_v1;
begin
  perform crm_private.warehouse_demand_actor_v1('order');
  select * into approval from crm_private.warehouse_demand_orders_v1
  where kind='autoorder' and restored_at is null and exported_at is null and deleted_at is null
  order by approved_at desc,id desc limit 1;
  if not found then return null;end if;
  return jsonb_build_object('id',approval.id,'approved_at',approval.approved_at,'snapshot',approval.snapshot);
end;
$$;

create or replace function public.warehouse_demand_export_order_v1(p_order_id uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
  select public.warehouse_demand_archive_order_v3(p_order_id);
$$;
create or replace function public.warehouse_demand_archive_order_v3(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
  approved crm_private.warehouse_demand_orders_v1;
begin
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  select * into approved from crm_private.warehouse_demand_orders_v1
  where id=p_order_id and kind='autoorder' and restored_at is null and deleted_at is null;
  if not found then raise exception 'Сохранённый заказ не найден. Обновите список заказов.' using errcode='22023';end if;
  if jsonb_typeof(approved.snapshot->'request_lines') is distinct from 'array' then
    raise exception 'Пересохраните заказ в новой версии, чтобы закрепить заявки за ним.' using errcode='22023';
  end if;

  if approved.exported_at is null then
    insert into crm_private.warehouse_demand_order_lines_v1(order_id,batch_id,sku,qty,ordered_qty,outcome)
    with planned as (
      select * from jsonb_to_recordset(approved.snapshot->'rows')
        r(sku text,order_qty numeric,vitebsk numeric,excluded boolean,excess boolean)
    ), requests as (
      select l.batch_id,l.sku,least(l.qty,s.qty) qty,b.created_at
      from jsonb_to_recordset(approved.snapshot->'request_lines') s(batch_id uuid,sku text,qty integer)
      join crm_private.warehouse_demand_open_lines_v1() l using(batch_id,sku)
      join crm_private.warehouse_demand_batches_v1 b on b.id=l.batch_id
    ), allocated as (
      select l.*,p.excluded,p.excess,
        floor(greatest(coalesce(p.vitebsk,0),0)) in_stock,coalesce(p.order_qty,0) order_qty,
        coalesce(sum(l.qty) over(partition by l.sku order by l.created_at,l.batch_id
          rows between unbounded preceding and 1 preceding),0) prior_qty
      from requests l join planned p using(sku)
    ), resolved as (
      select a.*,least(a.qty,greatest(a.in_stock-a.prior_qty,0)) local_qty,
        greatest(0,least(a.qty+a.prior_qty,a.in_stock+a.order_qty)-greatest(a.prior_qty,a.in_stock)) from_order
      from allocated a
    )
    select approved.id,batch_id,sku,qty,from_order::integer,
      case when from_order+local_qty=qty then case when from_order>0 then 'ordered' else 'covered' end
           when from_order>0 then 'shortfall'
           when excluded then 'excluded' when excess then 'excess' else 'shortfall' end
    from resolved;
    update crm_private.warehouse_demand_orders_v1 set exported_at=now(),exported_by=actor.id
    where id=approved.id returning * into approved;
  end if;

  return jsonb_build_object('id',approved.id,'archived_at',approved.exported_at,
    'archived_qty',(select coalesce(sum(qty),0) from crm_private.warehouse_demand_order_lines_v1 where order_id=approved.id));
end;
$$;
revoke all on function public.warehouse_demand_archive_order_v3(uuid) from public,anon;
grant execute on function public.warehouse_demand_archive_order_v3(uuid) to authenticated;
