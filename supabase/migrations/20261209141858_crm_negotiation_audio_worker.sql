alter table public.crm_negotiation_training_v1
  add column audio_storage_id uuid,
  add column audio_type text,
  add column audio_parts integer check (audio_parts between 1 and 64),
  add column scribe_next_part integer not null default 0 check (scribe_next_part >= 0),
  add column scribe_failures integer not null default 0 check (scribe_failures >= 0),
  add column processing_error text;

create index crm_negotiations_processing_due_v1
  on public.crm_negotiation_training_v1 (next_poll_at, created_at)
  where audio_state = 'queued' or (audio_state in ('ready','error') and job_id is not null);

insert into storage.buckets (id,name,public,file_size_limit)
values ('crm-negotiation-audio-v1','crm-negotiation-audio-v1',false,5242880)
on conflict (id) do nothing;

select vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'crm_negotiation_worker_v1')
where not exists (select 1 from vault.secrets where name='crm_negotiation_worker_v1');

create function public.crm_negotiation_worker_auth_v1(p_token text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from vault.decrypted_secrets
    where name='crm_negotiation_worker_v1'
      and sha256(convert_to(decrypted_secret,'UTF8')) = sha256(convert_to(p_token,'UTF8')));
$$;
revoke all on function public.crm_negotiation_worker_auth_v1(text) from public,anon,authenticated;
grant execute on function public.crm_negotiation_worker_auth_v1(text) to service_role;

create function crm_private.crm_negotiation_worker_dispatch_v1()
returns bigint language sql security definer set search_path='' as $$
  select net.http_post(
    url:='https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/crm-negotiation-training-v1',
    headers:=jsonb_build_object('x-crm-negotiation-worker',decrypted_secret),
    timeout_milliseconds:=90000
  )
  from vault.decrypted_secrets where name='crm_negotiation_worker_v1'
    and exists(select 1 from public.crm_negotiation_training_v1
      where (audio_state='queued' or (audio_state in ('ready','error') and job_id is not null))
        and next_poll_at<=now() and busy_until<=now());
$$;
revoke all on function crm_private.crm_negotiation_worker_dispatch_v1() from public,anon,authenticated;

select cron.schedule('crm-negotiation-worker-v1','* * * * *',
  'select crm_private.crm_negotiation_worker_dispatch_v1()');
