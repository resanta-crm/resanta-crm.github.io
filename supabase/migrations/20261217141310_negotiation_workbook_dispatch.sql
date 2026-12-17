CREATE OR REPLACE FUNCTION crm_private.crm_negotiation_worker_dispatch_v1()
 RETURNS bigint
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select net.http_post(
    url:='https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/crm-negotiation-training-v1',
    headers:=jsonb_build_object('x-crm-negotiation-worker',decrypted_secret),
    timeout_milliseconds:=90000
  )
  from vault.decrypted_secrets where name='crm_negotiation_worker_v1'
    and exists(select 1 from public.crm_negotiation_training_v1
      where archived_at is null and busy_until<=now() and (
        ((audio_state='queued' or speaker_retry='queued' or (audio_state in ('ready','error') and job_id is not null))
          and next_poll_at<=now())
        or (workspace='production' and audio_state='ready' and followup_state='pending'
          and speaker_retry is distinct from 'queued')
        or (workspace='production' and audio_state='ready' and workbook_state in ('pending','working')
          and followup_state in ('ready','failed','working') and speaker_retry is distinct from 'queued'
          and workbook_next_poll_at<=now())
      ));
$function$
;
