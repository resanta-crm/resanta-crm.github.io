-- The existing branch worker must accept delayed reports outside business hours.
select cron.schedule('vitebsk-branch-sales-refresh-v1', '5,35 * * * *',
  'select crm_private.vitebsk_sales_refresh_dispatch_v1()');

-- Expose only the status of the last mailbox check, rather than its raw error text.
create or replace function public.crm_control_sales_summary_v2(p_month text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  summary jsonb;
  import_fact jsonb;
begin
  summary := public.crm_control_sales_summary_v1(p_month);
  select jsonb_build_object('sent_at', s.source_message_at, 'imported_at', s.last_success_at,
    'checked_at', s.last_check_at, 'status', s.status,
    'check_result', split_part(s.last_check_result, ':', 1) || ':')
  into import_fact from public.crm_import_status s
  where s.source='sales' and s.report_period=p_month;
  return summary || jsonb_build_object('import_fact', import_fact);
end;
$$;
