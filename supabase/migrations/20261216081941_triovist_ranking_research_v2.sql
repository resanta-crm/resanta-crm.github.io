set local lock_timeout = '3s';
set local statement_timeout = '60s';

create schema triovist_ranking_private_v2;
revoke all on schema triovist_ranking_private_v2 from public, anon, authenticated, service_role;
grant usage on schema triovist_ranking_private_v2 to authenticated, service_role;
alter default privileges in schema triovist_ranking_private_v2 revoke execute on functions from public;

create table triovist_ranking_private_v2.runs (
  id bigint generated always as identity primary key,
  fingerprint text not null unique check (fingerprint ~ '^[0-9a-f]{64}$'),
  source_at timestamptz not null,
  source_key text,
  history jsonb not null,
  worker_version text not null,
  coverage jsonb not null default '{}'::jsonb,
  status text not null default 'running' check (status in ('running','completed','failed')),
  job_count integer not null check (job_count between 1 and 1000),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  elapsed_ms integer,
  error_code text
);
create index triovist_ranking_complete_v2
  on triovist_ranking_private_v2.runs (source_at desc,id desc) where status='completed';

create table triovist_ranking_private_v2.jobs (
  id bigint generated always as identity primary key,
  run_id bigint not null references triovist_ranking_private_v2.runs(id),
  group_id text not null check (group_id ~ '^[0-9a-f]{32}$'),
  category text not null,
  subgroup text not null,
  sku_count integer not null check (sku_count > 0),
  status text not null default 'pending' check (status in ('pending','running','completed','failed')),
  attempt integer not null default 0 check (attempt between 0 and 3),
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  last_failure_token uuid,
  error_code text,
  finished_at timestamptz,
  unique (run_id,group_id),
  check (case when status='running' then lease_token is not null and lease_expires_at is not null
              else lease_token is null and lease_expires_at is null end)
);
create index triovist_ranking_queue_v2
  on triovist_ranking_private_v2.jobs (run_id,status,available_at,id);

create table triovist_ranking_private_v2.results (
  job_id bigint primary key references triovist_ranking_private_v2.jobs(id),
  published_at timestamptz not null default now(),
  lease_token uuid,
  summary jsonb not null check (jsonb_typeof(summary)='object'),
  model jsonb not null check (jsonb_typeof(model)='object'),
  source_coverage jsonb not null default '{}'::jsonb check (jsonb_typeof(source_coverage)='object'),
  hypotheses jsonb not null check (jsonb_typeof(hypotheses)='array')
);
create index triovist_ranking_hypotheses_v2
  on triovist_ranking_private_v2.results using gin (hypotheses jsonb_path_ops);

alter table triovist_ranking_private_v2.runs enable row level security;
alter table triovist_ranking_private_v2.jobs enable row level security;
alter table triovist_ranking_private_v2.results enable row level security;
revoke all on all tables in schema triovist_ranking_private_v2 from public, anon, authenticated, service_role;
revoke all on all sequences in schema triovist_ranking_private_v2 from public, anon, authenticated, service_role;

create function triovist_ranking_private_v2.group_id(p_category text,p_subgroup text)
returns text language sql immutable strict set search_path = ''
as $$
  select left(encode(sha256(convert_to(p_category,'UTF8') || decode('00','hex') ||
    convert_to(p_subgroup,'UTF8')),'hex'),32);
$$;

create function triovist_ranking_private_v2.finish_run(p_run_id bigint)
returns text language plpgsql set search_path = ''
as $$
declare
  v_status text;
  v_failed integer;
  v_open integer;
  v_succeeded integer;
  v_finished timestamptz := clock_timestamp();
begin
  select status into strict v_status from triovist_ranking_private_v2.runs where id=p_run_id;
  if v_status<>'running' then return v_status; end if;
  select count(*) filter (where status='failed'), count(*) filter (where status in ('pending','running')),
    count(*) filter (where status='completed')
  into v_failed,v_open,v_succeeded
  from triovist_ranking_private_v2.jobs where run_id=p_run_id;
  if v_open>0 then return 'running'; end if;

  v_status := case when v_failed>0 then 'failed' else 'completed' end;
  update triovist_ranking_private_v2.runs
  set status=v_status,finished_at=v_finished,
    elapsed_ms=least(2147483647,greatest(0,floor(extract(epoch from v_finished-started_at)*1000)))::integer,
    error_code=case when v_failed>0 then 'group_failed' end,
    coverage=coverage || jsonb_build_object('group_count',job_count,
      'completed_groups',v_succeeded,'failed_groups',v_failed)
  where id=p_run_id and status='running';
  return v_status;
end;
$$;

create function triovist_ranking_private_v2.put_result(p_job_id bigint,p_result jsonb,p_lease_token uuid)
returns void language plpgsql set search_path = ''
as $$
declare
  v_job triovist_ranking_private_v2.jobs%rowtype;
  v_group jsonb := p_result->'group';
  v_hypotheses jsonb := p_result->'hypotheses';
  v_model jsonb := p_result->'model';
  v_source_coverage jsonb := coalesce(p_result->'coverage','{}'::jsonb);
  v_factor_count integer;
  v_distinct_count integer;
begin
  select * into strict v_job from triovist_ranking_private_v2.jobs where id=p_job_id;
  if jsonb_typeof(v_group) is distinct from 'object' or jsonb_typeof(v_model) is distinct from 'object'
    or jsonb_typeof(v_source_coverage) is distinct from 'object' or octet_length(v_source_coverage::text)>65536
    or jsonb_typeof(v_hypotheses) is distinct from 'array' or octet_length(p_result::text)>524288
    or v_group->>'id' is distinct from v_job.group_id or v_group->>'category' is distinct from v_job.category
    or v_group->>'subgroup' is distinct from v_job.subgroup then
    raise exception 'ranking_research_invalid_result' using errcode='22023';
  end if;
  if jsonb_array_length(v_hypotheses) not between 1 and 64 then
    raise exception 'ranking_research_hypotheses_limit' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_hypotheses) h
    where jsonb_typeof(h) is distinct from 'object'
      or coalesce(h->>'factor','') !~ '^[a-z][a-z0-9_]{0,47}$'
      or coalesce(h->>'status','') not in ('new','checking','probable','refuted','insufficient_data')
      or h->>'id' is distinct from left(encode(sha256(convert_to(v_job.category,'UTF8') ||
        decode('00','hex') || convert_to(v_job.subgroup,'UTF8') ||
        decode('00','hex') || convert_to(h->>'factor','UTF8')),'hex'),32)
  ) then
    raise exception 'ranking_research_invalid_hypothesis' using errcode='22023';
  end if;
  select count(*),count(distinct h->>'factor') into v_factor_count,v_distinct_count
  from jsonb_array_elements(v_hypotheses) h;
  if v_factor_count<>v_distinct_count then
    raise exception 'ranking_research_duplicate_factor' using errcode='22023';
  end if;
  insert into triovist_ranking_private_v2.results(job_id,lease_token,summary,model,source_coverage,hypotheses)
  values (v_job.id,p_lease_token,v_group,v_model,v_source_coverage,v_hypotheses);
  update triovist_ranking_private_v2.jobs
    set status='completed',finished_at=clock_timestamp(),lease_token=null,lease_expires_at=null,error_code=null
  where id=v_job.id;
end;
$$;

create function triovist_ranking_private_v2.work(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' set lock_timeout = '3s'
as $$
declare
  v_run triovist_ranking_private_v2.runs%rowtype;
  v_job triovist_ranking_private_v2.jobs%rowtype;
  v_at timestamptz;
  v_source_at timestamptz;
  v_source_key text;
  v_fingerprint text;
  v_version text;
  v_history jsonb;
  v_coverage jsonb;
  v_groups jsonb;
  v_sku_count integer;
  v_run_id bigint;
  v_job_id bigint;
  v_token uuid;
  v_error text;
  v_result jsonb;
  v_status text;
  v_imported integer := 0;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>2097152 then
    raise exception 'ranking_research_invalid_payload' using errcode='22023';
  end if;

  -- Work is computed outside this transaction. Serializing short queue transitions
  -- protects leases and publishes the batch only after its final job is committed.
  if not pg_try_advisory_xact_lock(58342,2) then
    raise exception 'ranking_research_queue_busy' using errcode='55P03';
  end if;
  v_at := clock_timestamp();

  if p_action='enqueue' then
    v_source_at := (p_payload->>'source_at')::timestamptz;
    v_source_key := nullif(p_payload->>'source_key','');
    v_version := coalesce(nullif(p_payload->>'worker_version',''),'ranking-research-v2');
    v_history := coalesce(p_payload->'history','35'::jsonb);
    v_coverage := coalesce(p_payload->'coverage','{}'::jsonb);
    if v_source_at is null or not isfinite(v_source_at) or v_source_at>v_at+interval '2 minutes'
      or coalesce(v_source_key,'') !~ '^[a-zA-Z0-9._:/-]{0,160}$'
      or v_version !~ '^[a-zA-Z0-9._-]{1,64}$'
      or jsonb_typeof(v_history) not in ('number','object') or octet_length(v_history::text)>2048
      or jsonb_typeof(v_coverage) is distinct from 'object' or octet_length(v_coverage::text)>65536 then
      raise exception 'ranking_research_invalid_enqueue' using errcode='22023';
    end if;
    if jsonb_typeof(v_history)='number' and
       (v_history::text !~ '^[0-9]{1,3}$' or (v_history::text)::integer not between 1 and 90) then
      raise exception 'ranking_research_invalid_history' using errcode='22023';
    end if;
    v_fingerprint := encode(sha256(convert_to(jsonb_build_array(
      extract(epoch from v_source_at),v_source_key,v_version,v_history
    )::text,'UTF8')),'hex');
    select * into v_run from triovist_ranking_private_v2.runs where fingerprint=v_fingerprint;
    if found then
      return jsonb_build_object('run_id',v_run.id,'status',v_run.status,'job_count',v_run.job_count,
        'source_at',v_run.source_at,'source_key',v_run.source_key,'reused',true);
    end if;

    -- Do not accumulate batches when a worker is offline or draining retries.
    select * into v_run from triovist_ranking_private_v2.runs
    where status='running' order by id limit 1;
    if found then
      return jsonb_build_object('run_id',v_run.id,'status',v_run.status,'job_count',v_run.job_count,
        'source_at',v_run.source_at,'source_key',v_run.source_key,'already_active',true);
    end if;

    with catalog as materialized (
      select src.category,src.subgroup,btrim(src.sku) as sku
      from triovist_listing_ai.source_rows() src
      where nullif(btrim(src.sku),'') is not null
        and length(src.category) between 1 and 200 and length(src.subgroup) between 1 and 200
        and concat_ws(' ',src.category,src.subgroup,src.sku,src.product_name)
          !~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'
    ),
    grouped as (
      select category,subgroup,count(distinct sku)::integer as sku_count
      from catalog group by category,subgroup
    )
    select coalesce(jsonb_agg(to_jsonb(g) order by g.category,g.subgroup),'[]'::jsonb),
      (select count(distinct sku)::integer from catalog)
    into v_groups,v_sku_count from grouped g;
    if jsonb_array_length(v_groups) not between 1 and 1000 then
      raise exception 'ranking_research_invalid_group_count' using errcode='22023';
    end if;
    insert into triovist_ranking_private_v2.runs(
      fingerprint,source_at,source_key,worker_version,history,coverage,job_count
    ) values (
      v_fingerprint,v_source_at,v_source_key,v_version,v_history,
      jsonb_build_object('sku_count',v_sku_count) || v_coverage || '{"experimental_confirmations":0}'::jsonb,
      jsonb_array_length(v_groups)
    ) returning * into v_run;
    insert into triovist_ranking_private_v2.jobs(run_id,group_id,category,subgroup,sku_count)
    select v_run.id,triovist_ranking_private_v2.group_id(g.category,g.subgroup),g.category,g.subgroup,g.sku_count
    from jsonb_to_recordset(v_groups) g(category text,subgroup text,sku_count integer)
    order by g.category,g.subgroup;
    return jsonb_build_object('run_id',v_run.id,'status',v_run.status,'job_count',v_run.job_count,
      'source_at',v_run.source_at,'source_key',v_run.source_key,'reused',false);
  end if;

  if p_action in ('claim','import') then
    v_run_id := (p_payload->>'run_id')::bigint;
    if p_action='import' and coalesce(v_run_id,0)<=0 then
      raise exception 'ranking_research_missing_run' using errcode='22023';
    end if;
    select * into v_run from triovist_ranking_private_v2.runs
    where (v_run_id is null or id=v_run_id)
      and (p_action='import' or status='running')
    order by id limit 1;
    if not found then return null; end if;

    if p_action='claim' then
      update triovist_ranking_private_v2.jobs
      set status=case when attempt>=3 then 'failed' else 'pending' end,
        available_at=v_at,last_failure_token=lease_token,lease_token=null,lease_expires_at=null,
        finished_at=case when attempt>=3 then v_at end,error_code='lease_expired'
      where run_id=v_run.id and status='running' and lease_expires_at<=v_at;

      select * into v_job from triovist_ranking_private_v2.jobs
      where run_id=v_run.id and status='pending' and attempt<3 and available_at<=v_at
      order by attempt,id limit 1;
      if not found then
        perform triovist_ranking_private_v2.finish_run(v_run.id);
        return null;
      end if;
      update triovist_ranking_private_v2.jobs
      set status='running',attempt=attempt+1,lease_token=gen_random_uuid(),
        lease_expires_at=v_at+interval '120 seconds',last_failure_token=null,error_code=null
      where id=v_job.id returning * into v_job;

      return jsonb_build_object('job_id',v_job.id,'run_id',v_run.id,'group_id',v_job.group_id,
        'category',v_job.category,'subgroup',v_job.subgroup,'sku_count',v_job.sku_count,
        'source_at',v_run.source_at,'source_key',v_run.source_key,'worker_version',v_run.worker_version,
        'history',v_run.history,'attempt',v_job.attempt,'lease_token',v_job.lease_token,
        'lease_expires_at',v_job.lease_expires_at);
    end if;

    if jsonb_typeof(p_payload->'results') is distinct from 'array' then
      raise exception 'ranking_research_invalid_import' using errcode='22023';
    end if;
    if jsonb_array_length(p_payload->'results') not between 1 and 12 then
      raise exception 'ranking_research_import_limit' using errcode='22023';
    end if;
    for v_result in select value from jsonb_array_elements(p_payload->'results') loop
      select * into v_job from triovist_ranking_private_v2.jobs
      where run_id=v_run.id and group_id=v_result#>>'{group,id}';
      if not found then
        raise exception 'ranking_research_unknown_import_group' using errcode='22023';
      end if;
      if v_job.status='completed' and exists (
        select 1 from triovist_ranking_private_v2.results x where x.job_id=v_job.id
          and x.summary=v_result->'group' and x.model=v_result->'model' and x.hypotheses=v_result->'hypotheses'
          and x.source_coverage=coalesce(v_result->'coverage','{}'::jsonb)
      ) then
        continue;
      end if;
      if v_run.status<>'running' or v_job.status<>'pending' then
        raise exception 'ranking_research_import_conflict' using errcode='23505';
      end if;
      perform triovist_ranking_private_v2.put_result(v_job.id,v_result,null);
      v_imported := v_imported+1;
    end loop;
    return jsonb_build_object('run_id',v_run.id,'imported',v_imported,
      'status',triovist_ranking_private_v2.finish_run(v_run.id));
  end if;

  if p_action not in ('publish','fail') or p_action is null then
    raise exception 'ranking_research_unknown_action' using errcode='22023';
  end if;
  v_job_id := (p_payload->>'job_id')::bigint;
  v_token := (p_payload->>'lease_token')::uuid;
  v_result := p_payload->'result';
  v_error := coalesce(p_payload->>'error_code','worker_failed');
  if coalesce(v_job_id,0)<=0 or v_token is null or v_error !~ '^[a-z][a-z0-9_]{0,63}$' then
    raise exception 'ranking_research_invalid_job' using errcode='22023';
  end if;
  select * into v_job from triovist_ranking_private_v2.jobs where id=v_job_id;
  if not found then
    raise exception 'ranking_research_invalid_job' using errcode='22023';
  end if;
  select * into strict v_run from triovist_ranking_private_v2.runs where id=v_job.run_id;

  if (p_action='publish' and v_job.status='completed' and exists (
    select 1 from triovist_ranking_private_v2.results x where x.job_id=v_job.id
      and x.lease_token=v_token and x.summary=v_result->'group'
      and x.model=v_result->'model' and x.hypotheses=v_result->'hypotheses'
      and x.source_coverage=coalesce(v_result->'coverage','{}'::jsonb)
  )) or (p_action='fail' and v_job.status in ('pending','failed')
    and v_job.last_failure_token=v_token and v_job.error_code=v_error) then
    return jsonb_build_object('job_id',v_job.id,'run_id',v_run.id,'job_status',v_job.status,
      'run_status',v_run.status,'reused',true);
  end if;
  if v_run.status<>'running' or v_job.status<>'running' or v_job.lease_token is distinct from v_token
    or v_job.lease_expires_at<=v_at then
    raise exception 'ranking_research_stale_lease' using errcode='22023';
  end if;

  if p_action='publish' then
    perform triovist_ranking_private_v2.put_result(v_job.id,v_result,v_token);
    v_status := 'completed';
  else
    v_status := case when v_job.attempt>=3 then 'failed' else 'pending' end;
    update triovist_ranking_private_v2.jobs
    set status=v_status,lease_token=null,lease_expires_at=null,last_failure_token=v_token,
      available_at=v_at+make_interval(secs=>30*v_job.attempt),
      finished_at=case when v_status='failed' then v_at end,error_code=v_error
    where id=v_job.id;
  end if;
  return jsonb_build_object('job_id',v_job.id,'run_id',v_run.id,'job_status',v_status,
    'run_status',triovist_ranking_private_v2.finish_run(v_run.id));
end;
$$;

create function triovist_ranking_private_v2.view_result(p_view text,p_id text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_run triovist_ranking_private_v2.runs%rowtype;
  v_result jsonb;
begin
  if not triovist_listing_ai.owner_allowed() then
    raise exception 'ranking_research_owner_only' using errcode='42501';
  end if;
  if p_view in ('group','history') and coalesce(p_id,'') !~ '^[0-9a-f]{32}$' then
    return case when p_view='history' then '{"versions":[]}'::jsonb else null end;
  end if;

  select * into v_run from triovist_ranking_private_v2.runs
  where status='completed' order by source_at desc,id desc limit 1;

  if p_view='groups' then
    select jsonb_build_object(
      'groups',coalesce(jsonb_agg(x.summary order by j.category,j.subgroup),'[]'::jsonb),
      'latest_run',case when v_run.id is not null then to_jsonb(v_run)
        - 'fingerprint' - 'source_key' - 'history' end,
      'coverage',coalesce(v_run.coverage,'{}'::jsonb)
    ) into v_result
    from triovist_ranking_private_v2.jobs j join triovist_ranking_private_v2.results x on x.job_id=j.id
    where j.run_id=v_run.id;
  elsif p_view='group' then
    select jsonb_build_object('group',x.summary,'model',x.model,'sources',x.source_coverage,'hypotheses',coalesce((
      select jsonb_agg(h order by h->>'factor') from jsonb_array_elements(x.hypotheses) h
    ),'[]'::jsonb)) into v_result
    from triovist_ranking_private_v2.jobs j join triovist_ranking_private_v2.results x on x.job_id=j.id
    where j.run_id=v_run.id and j.group_id=p_id;
  elsif p_view='history' then
    select jsonb_build_object('versions',coalesce(jsonb_agg(
      h.h || jsonb_build_object('source_at',h.source_at,'finished_at',h.finished_at,'version',h.worker_version)
      order by h.source_at desc,h.id desc),'[]'::jsonb)) into v_result
    from (
      select h,r.source_at,r.finished_at,r.worker_version,r.id
      from triovist_ranking_private_v2.results x
      join triovist_ranking_private_v2.jobs j on j.id=x.job_id
      join triovist_ranking_private_v2.runs r on r.id=j.run_id
      cross join lateral jsonb_array_elements(x.hypotheses) h
      where r.status='completed' and x.hypotheses @> jsonb_build_array(jsonb_build_object('id',p_id))
        and h->>'id'=p_id
      order by r.source_at desc,r.id desc limit 50
    ) h;
  elsif p_view='runs' then
    with recent as (
      select id,status,started_at,finished_at,source_at,error_code,elapsed_ms,worker_version
      from triovist_ranking_private_v2.runs order by id desc limit 40
    ),
    with_jobs as (
      select r.*,j.attempt,j.completed_groups,j.running_groups,j.failed_groups,j.job_count
      from recent r cross join lateral (
        select greatest(1,coalesce(max(attempt),0)) as attempt,
          count(*) filter (where status='completed') as completed_groups,
          count(*) filter (where status='running') as running_groups,
          count(*) filter (where status='failed') as failed_groups,count(*) as job_count
        from triovist_ranking_private_v2.jobs where run_id=r.id
      ) j
    )
    select jsonb_build_object('runs',coalesce(jsonb_agg(to_jsonb(j) order by id desc),'[]'::jsonb),
      'checks',coalesce((
        select jsonb_agg(jsonb_build_object(
          'status',case when c.status='completed' then 'refreshed' when c.status='failed' then 'failed' else 'waiting' end,
          'checked_at',coalesce(c.finished_at,c.started_at),'elapsed_ms',c.elapsed_ms,'error_code',c.error_code
        ) order by c.id desc) from (select * from recent order by id desc limit 25) c
      ),'[]'::jsonb)) into v_result from with_jobs j;
  elsif p_view='handoff' then
    select jsonb_build_object('run_id',v_run.id,'hypotheses',coalesce(jsonb_agg(
      h || jsonb_build_object('group_id',j.group_id,'usage','association_only') order by j.group_id,h->>'factor'
    ),'[]'::jsonb)) into v_result
    from triovist_ranking_private_v2.jobs j join triovist_ranking_private_v2.results x on x.job_id=j.id
    cross join lateral jsonb_array_elements(x.hypotheses) h
    where j.run_id=v_run.id and h->>'status'='probable';
  else
    raise exception 'ranking_research_unknown_view' using errcode='22023';
  end if;
  return v_result;
end;
$$;

create function public.triovist_ranking_research_v2(p_view text,p_id text default null)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select triovist_ranking_private_v2.view_result(p_view,p_id) $$;

create function public.triovist_ranking_work_v2(p_action text,p_payload jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select triovist_ranking_private_v2.work(p_action,p_payload) $$;

revoke all on all functions in schema triovist_ranking_private_v2 from public, anon, authenticated, service_role;
grant execute on function triovist_ranking_private_v2.view_result(text,text) to authenticated;
grant execute on function triovist_ranking_private_v2.work(text,jsonb) to service_role;
revoke all on function public.triovist_ranking_research_v2(text,text),
  public.triovist_ranking_work_v2(text,jsonb) from public, anon, authenticated, service_role;
grant execute on function public.triovist_ranking_research_v2(text,text) to authenticated;
grant execute on function public.triovist_ranking_work_v2(text,jsonb) to service_role;
