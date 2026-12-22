-- Use Storage API rather than deleting storage.objects metadata directly.
select cron.schedule('crm-year-export-cleanup-v1','10 */6 * * *', $$
  select net.http_post(
    url:='https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/crm-year-export-cleanup-v1',
    headers:=jsonb_build_object('content-type','application/json','x-crm-cleanup',decrypted_secret),
    body:='{}'::jsonb,timeout_milliseconds:=15000
  ) from vault.decrypted_secrets where name='crm_year_export_cleanup_v1'
$$);
