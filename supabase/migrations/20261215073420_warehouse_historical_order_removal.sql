create or replace function public.warehouse_demand_delete_order_v1(p_order_id uuid)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  actor public.users := crm_private.warehouse_demand_actor_v1('order');
begin
  lock table crm_private.warehouse_demand_batches_v1 in share row exclusive mode;
  update crm_private.warehouse_demand_orders_v1
  set deleted_at=coalesce(deleted_at,now()),deleted_by=coalesce(deleted_by,actor.id),
    restored_at=case when exported_at is null then coalesce(restored_at,now()) else restored_at end,
    fingerprint=md5('deleted:'||id::text)
  where id=p_order_id and kind in ('autoorder','historic_calculation');
  if not found then raise exception 'Заказ не найден' using errcode='22023';end if;
end;
$$;
revoke all on function public.warehouse_demand_delete_order_v1(uuid) from public,anon;
grant execute on function public.warehouse_demand_delete_order_v1(uuid) to authenticated;
