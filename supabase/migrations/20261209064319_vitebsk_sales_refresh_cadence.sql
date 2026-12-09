create table crm_private.vitebsk_sales_refresh_history_v1 (
  report_day date not null,
  source_at timestamptz not null,
  committed_at timestamptz not null default clock_timestamp(),
  primary key (report_day, source_at)
);

create function crm_private.vitebsk_sales_refresh_record_v1()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into crm_private.vitebsk_sales_refresh_history_v1(report_day,source_at)
  values(new.report_day,new.source_at) on conflict do nothing;
  return new;
end;
$$;
revoke all on function crm_private.vitebsk_sales_refresh_record_v1() from public, anon, authenticated;
create trigger vitebsk_sales_refresh_history_v1
after insert or update of source_at on public.crm_vitebsk_sales_cuts_v1
for each row execute function crm_private.vitebsk_sales_refresh_record_v1();

-- Transfer existing mail credentials directly from the repository's secret store.
-- The worker reads only these named secrets; the dispatch token never reaches the browser.
create function public.crm_vitebsk_sales_worker_install_v1(p_user text, p_pass text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  existing_id uuid;
begin
  if p_user is null or p_user !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    or p_pass is null or length(p_pass) < 12 or length(p_pass) > 100 then
    raise exception 'invalid_sales_worker_config';
  end if;

  select id into existing_id from vault.secrets where name = 'vitebsk_sales_mail_v1';
  if existing_id is null then
    perform vault.create_secret(jsonb_build_object('user',p_user,'pass',p_pass)::text,'vitebsk_sales_mail_v1');
  else
    perform vault.update_secret(existing_id,jsonb_build_object('user',p_user,'pass',p_pass)::text);
  end if;
  if not exists (select 1 from vault.secrets where name = 'vitebsk_sales_dispatch_v1') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'vitebsk_sales_dispatch_v1');
  end if;
  return true;
end;
$$;
revoke all on function public.crm_vitebsk_sales_worker_install_v1(text,text) from public, anon, authenticated;
grant execute on function public.crm_vitebsk_sales_worker_install_v1(text,text) to service_role;

create function public.crm_vitebsk_sales_worker_config_v1(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select mail.decrypted_secret::jsonb
  from vault.decrypted_secrets mail
  where mail.name='vitebsk_sales_mail_v1' and exists (
    select 1 from vault.decrypted_secrets token
    where token.name='vitebsk_sales_dispatch_v1'
      and sha256(convert_to(token.decrypted_secret,'UTF8'))=sha256(convert_to(p_token,'UTF8'))
  );
$$;
revoke all on function public.crm_vitebsk_sales_worker_config_v1(text) from public, anon, authenticated;
grant execute on function public.crm_vitebsk_sales_worker_config_v1(text) to service_role;

create function crm_private.vitebsk_sales_refresh_dispatch_v1()
returns bigint language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/vitebsk-branch-sales-refresh-v1',
    headers := jsonb_build_object('x-vitebsk-sales-worker',token.decrypted_secret),
    timeout_milliseconds := 90000
  )
  from vault.decrypted_secrets token where name='vitebsk_sales_dispatch_v1';
$$;
revoke all on function crm_private.vitebsk_sales_refresh_dispatch_v1() from public, anon, authenticated;

-- Poll during the hours of the 1C export, including a window for late mail.
select cron.schedule(
  'vitebsk-branch-sales-refresh-v1', '5,20,35,50 6-17 * * *',
  'select crm_private.vitebsk_sales_refresh_dispatch_v1()'
);
