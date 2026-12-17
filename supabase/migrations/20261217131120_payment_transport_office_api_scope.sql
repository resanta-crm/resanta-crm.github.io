CREATE OR REPLACE FUNCTION public.crm_api_pre_request_v23624()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  v_sub text := coalesce((nullif(current_setting('request.jwt.claims',true),'')::jsonb)->>'sub','');
  v_path text := coalesce(current_setting('request.path',true),'');
begin
  if v_sub ~ '^[0-9a-f-]{36}$' and exists (
     select 1
     from public.warehouse_pick_devices_v1 dev
     where dev.auth_user_id=v_sub::uuid and dev.is_active
  ) then
    if v_path ~ '(^|/)rpc/warehouse_pick_(device_key|role|list|detail|notification_status)_v1$' then
      return;
    end if;
    raise sqlstate 'PGRST' using
      message=json_build_object(
        'code','TSD_SCOPE_DENIED',
        'message','Разрешены только назначенные заказы ТСД',
        'details',v_path,
        'hint','Откройте терминал сборки'
      )::text,
      detail=json_build_object('status',403,'headers',json_build_object())::text;
  end if;

  if v_sub <> '2dbc61f6-13e6-4940-b6c3-a898d785f1c6' then
    return;
  end if;

  if v_path = 'users'
     or v_path like 'rpc/payment_registry_%'
     or v_path like '%/users'
     or v_path like '%/rpc/payment_registry_%'
     or v_path ~ '(^|/)rpc/payment_transport_(month|confirm)_v1$'
     or v_path like 'rpc/warehouse_inventory_%'
     or v_path like '%/rpc/warehouse_inventory_%'
     or v_path like 'rpc/warehouse_receiving_%'
     or v_path like '%/rpc/warehouse_receiving_%'
     or v_path ~ '(^|/)rpc/warehouse_pick_(role|list|detail|finance|duplicate_check|create_draft|notification_status|devices_list|assign_device|unassign_pending|pair_start)_v1$'
     or v_path ~ '(^|/)rpc/warehouse_pick_apply_revision_v2$'
     or v_path ~ '(^|/)rpc/warehouse_pick_split_assign_v2$'
     or v_path ~ '(^|/)rpc/warehouse_pick_manual_close_v236222$'
  then
    return;
  end if;

  raise sqlstate 'PGRST' using
    message=json_build_object(
      'code','OFFICE_MANAGER_SCOPE_DENIED',
      'message','Доступ офис-менеджера ограничен безналичными оплатами, уценкой, инвентаризацией, приёмкой товара и заказами',
      'details',v_path,
      'hint','Откройте разрешённый раздел CRM'
    )::text,
    detail=json_build_object('status',403,'headers',json_build_object())::text;
end;
$function$
;
