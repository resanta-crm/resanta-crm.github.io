-- Export the full recorded inventory in one snapshot, with a single scan-history pass.
create function public.warehouse_inventory_export_v1(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path=''
as $$
declare
  result jsonb;
begin
  if auth.uid() is null or not public.crm_inventory_can_manage_v1() then
    raise exception 'ACCESS_DENIED' using errcode='42501';
  end if;
  if not exists (
    select 1 from public.warehouse_inventory_sessions s
    where s.id=p_session_id and s.warehouse='Витебск'
  ) then
    raise exception 'Инвентаризация не найдена' using errcode='22023';
  end if;

  with last_scans as (
    select distinct on (lower(btrim(e.sku)))
      lower(btrim(e.sku)) as sku, e.actor_name, e.actor_email
    from public.warehouse_inventory_events e
    where e.session_id=p_session_id
    order by lower(btrim(e.sku)), e.created_at desc, e.id desc
  )
  select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
    'sku',i.sku,'product',i.product,'system_qty_onhand',i.system_qty_onhand,
    'counted_qty',i.counted_qty,'difference',i.counted_qty-i.system_qty_onhand,
    'last_counted_at',i.last_counted_at,'last_actor_name',e.actor_name,
    'last_actor_email',e.actor_email,'last_device_label',
    case lower(e.actor_email)
      when 'vitebsk@resanta.ru' then 'ТСД-1 · Начальник склада'
      when 'sidarovich_kn@resanta.ru' then 'ТСД-2 · Кладовщик'
      else case when e.actor_email is not null then 'CRM / другой терминал' end
    end
  ) order by (i.last_counted_at is null),abs(i.counted_qty-i.system_qty_onhand) desc,i.sku),'[]'::jsonb))
  into result
  from public.warehouse_inventory_items i
  left join last_scans e on e.sku=lower(btrim(i.sku))
  where i.session_id=p_session_id;
  return result;
end;
$$;
revoke all on function public.warehouse_inventory_export_v1(uuid) from public,anon;
grant execute on function public.warehouse_inventory_export_v1(uuid) to authenticated;
