set local lock_timeout='3s';
set local statement_timeout='30s';

create table triovist_ranking_private_v2.dispatch_state (
  singleton boolean primary key default true check(singleton),
  sent_at timestamptz not null,
  request_id bigint not null
);
alter table triovist_ranking_private_v2.dispatch_state enable row level security;
revoke all on triovist_ranking_private_v2.dispatch_state from public,anon,authenticated,service_role;

create function triovist_ranking_private_v2.dispatch(p_enqueue boolean default false)
returns text language plpgsql security definer set search_path=''
as $$
declare
  v_key text;
  v_at timestamptz := clock_timestamp();
  v_source_at timestamptz;
  v_request_id bigint;
  v_state triovist_ranking_private_v2.dispatch_state%rowtype;
begin
  if not pg_try_advisory_xact_lock(58342,10) then return 'already_dispatching'; end if;
  if not exists (select 1 from triovist_listing_ai.settings where enabled) then return 'disabled'; end if;
  if not p_enqueue and not exists (
    select 1 from triovist_ranking_private_v2.runs r
    join triovist_ranking_private_v2.jobs j on j.run_id=r.id
    where r.status='running' and
      ((j.status='pending' and j.available_at<=v_at) or (j.status='running' and j.lease_expires_at<=v_at))
  ) then return 'idle'; end if;

  select * into v_state from triovist_ranking_private_v2.dispatch_state;
  if found and v_state.sent_at>v_at-interval '105 seconds'
    and not exists (select 1 from net._http_response h where h.id=v_state.request_id) then return 'network_pending'; end if;
  if p_enqueue then
    select greatest(
      (select max(p.activated_at) from private.triovist_content_current_pointer_v236404 p),
      (select max(r.finished_at) from public.triovist_market_runs_v1 r where r.status in ('complete','partial'))
    ) into v_source_at;
    if v_source_at is null or v_source_at>v_at then return 'no_ready_source'; end if;
  end if;

  select decrypted_secret into v_key from vault.decrypted_secrets where name='triovist_ranking_cron_key_v2';
  if v_key is null or v_key !~ '^[0-9a-f]{64}$' then return 'dispatch_disabled'; end if;
  select net.http_post(
    url:='https://baqchjtvtmcfzwjjluhs.supabase.co/functions/v1/triovist-ranking-research-v2',
    body:=jsonb_build_object('enqueue',p_enqueue,'source_at',v_source_at),
    headers:=jsonb_build_object('content-type','application/json','x-resanta-research-key',v_key),
    timeout_milliseconds:=50000
  ) into v_request_id;
  insert into triovist_ranking_private_v2.dispatch_state(singleton,sent_at,request_id)
  values(true,v_at,v_request_id)
  on conflict(singleton) do update set sent_at=excluded.sent_at, request_id=excluded.request_id;
  return 'dispatched';
end;
$$;
revoke all on function triovist_ranking_private_v2.dispatch(boolean) from public,anon,authenticated,service_role;

select cron.schedule('triovist-ranking-v2-daily','5 8 * * *',
  'select triovist_ranking_private_v2.dispatch(true);');

-- Idle checks only read the queue and make no HTTP requests.
select cron.schedule('triovist-ranking-v2-queue','* * * * *',
  'select triovist_ranking_private_v2.dispatch(false);');
