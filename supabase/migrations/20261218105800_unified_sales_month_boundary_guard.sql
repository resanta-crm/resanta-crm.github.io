CREATE OR REPLACE FUNCTION public.crm_replace_sales_snapshot_unified(p_month date, p_field_rows jsonb, p_field_expected_qty numeric, p_field_expected_revenue numeric, p_triovist_rows jsonb, p_triovist_expected_qty numeric, p_triovist_expected_revenue numeric, p_source_file text, p_report_period text, p_report_date date, p_source_message_at timestamp with time zone, p_field_row_count integer, p_triovist_row_count integer, p_details text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_role text := coalesce(auth.jwt()->>'role','');
  v_field_inserted integer;
  v_field_count integer;
  v_field_qty numeric(18,3);
  v_field_revenue numeric(18,2);
  v_triovist jsonb;
begin
  if v_role <> 'service_role' then
    raise exception 'Unified sales import is allowed only for service_role' using errcode='42501';
  end if;
  if p_month is null then
    raise exception 'p_month is required' using errcode='22023';
  end if;
  if p_field_rows is null or jsonb_typeof(p_field_rows) <> 'array' or jsonb_array_length(p_field_rows)=0 then
    raise exception 'Field sales rows are empty; nothing changed' using errcode='22023';
  end if;
  if p_triovist_rows is null or jsonb_typeof(p_triovist_rows) <> 'array' or jsonb_array_length(p_triovist_rows)=0 then
    raise exception 'Triovist rows are empty; nothing changed' using errcode='22023';
  end if;

  -- GitHub and the independent database worker may receive the same report.
  -- Serialize writers and verify the source timestamp after acquiring the lock.
  if p_source_message_at is null then
    raise exception 'source_message_at is required' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('resanta_unified_sales_import',0));
  if exists (
    select 1 from public.crm_import_status
    where source in ('sales','triovist_sales') and source_message_at > p_source_message_at
      and (
        report_period = p_report_period
        -- Preserve the existing month-boundary repair when the two sources
        -- were previously imported for different periods.
        or not (
          exists (select 1 from public.crm_import_status
            where source in ('sales','triovist_sales') and report_period=p_report_period)
          and exists (select 1 from public.crm_import_status
            where source in ('sales','triovist_sales') and report_period<>p_report_period)
        )
      )
  ) or (
    select count(*) from public.crm_import_status
    where source in ('sales','triovist_sales') and source_message_at = p_source_message_at
      and status = 'ok'
  ) = 2 then
    return jsonb_build_object('skipped',true,'source_message_at',p_source_message_at);
  end if;

  v_field_inserted := public.replace_purchase_history_month_safe(p_month, p_field_rows);

  select count(*)::integer,
         round(coalesce(sum(qty),0),3)::numeric(18,3),
         round(coalesce(sum(revenue),0),2)::numeric(18,2)
    into v_field_count, v_field_qty, v_field_revenue
  from public.purchase_history
  where month=p_month;

  if v_field_count <> coalesce(p_field_row_count,-1)
     or v_field_inserted <> coalesce(p_field_row_count,-1)
     or v_field_qty <> round(coalesce(p_field_expected_qty,0),3)
     or v_field_revenue <> round(coalesce(p_field_expected_revenue,0),2) then
    raise exception 'Field sales verification failed: expected % rows / % qty / % BYN, got % rows / % qty / % BYN. All changes rolled back',
      p_field_row_count,
      round(coalesce(p_field_expected_qty,0),3),
      round(coalesce(p_field_expected_revenue,0),2),
      v_field_count,
      v_field_qty,
      v_field_revenue
      using errcode='22000';
  end if;

  v_triovist := public.triovist_replace_month_safe(
    to_char(p_month,'YYYY-MM-DD'),
    p_triovist_rows,
    p_source_file,
    p_triovist_expected_qty,
    p_triovist_expected_revenue
  );

  perform public.crm_set_import_status(
    'sales','ok',p_report_period,p_report_date,p_source_message_at,
    p_field_row_count,p_details,null
  );
  perform public.crm_set_import_status(
    'triovist_sales','ok',p_report_period,p_report_date,p_source_message_at,
    p_triovist_row_count,p_details,null
  );

  return jsonb_build_object(
    'month',to_char(p_month,'YYYY-MM'),
    'source_message_at',p_source_message_at,
    'field_rows',v_field_count,
    'field_qty',v_field_qty,
    'field_revenue',v_field_revenue,
    'triovist',v_triovist
  );
end;
$function$;

