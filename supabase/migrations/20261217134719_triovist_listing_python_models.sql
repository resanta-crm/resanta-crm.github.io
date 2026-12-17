set local lock_timeout='3s';
create schema triovist_listing_python_private;
revoke all on schema triovist_listing_python_private from public,anon,authenticated,service_role;
grant usage on schema triovist_listing_python_private to authenticated,service_role;
alter default privileges in schema triovist_listing_python_private revoke execute on functions from public;

create table triovist_listing_python_private.runs (
  id uuid primary key default gen_random_uuid(),
  research_run_id bigint not null references triovist_ranking_private_v2.runs(id),
  source_at timestamptz not null,
  engine text not null check(length(engine) between 1 and 80),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique(research_run_id,engine)
);
create table triovist_listing_python_private.groups (
  run_id uuid not null references triovist_listing_python_private.runs(id),
  group_id text not null check(group_id ~ '^[0-9a-f]{32}$'),
  category text not null,
  subgroup text not null,
  result jsonb check(result is null or jsonb_typeof(result)='object'),
  published_at timestamptz,
  primary key(run_id,group_id),
  check((result is null)=(published_at is null))
);
create index listing_python_group_idx on triovist_listing_python_private.groups(group_id,run_id);
create index listing_python_run_order on triovist_listing_python_private.runs(source_at desc,finished_at desc)
  where finished_at is not null;
alter table triovist_listing_python_private.runs enable row level security;
alter table triovist_listing_python_private.groups enable row level security;
revoke all on all tables in schema triovist_listing_python_private from public,anon,authenticated,service_role;

create function triovist_listing_python_private.read_model(p_group_id text,p_cutoff timestamptz)
returns jsonb language sql stable set search_path=''
as $$
  select jsonb_build_object('run_id',r.id,'source_at',r.source_at,'finished_at',r.finished_at,
    'status',g.result->>'status',
    'model',(g.result-'active_model')||jsonb_build_object('active_model',jsonb_build_object(
      'version',g.result#>'{active_model,version}','primary_target',g.result#>'{active_model,primary_target}',
      'targets',coalesce((select jsonb_object_agg(t.key,jsonb_build_object('family',t.value->'family',
        'trained_through',t.value->'trained_through','validated_through',t.value->'validated_through',
        'model_id',t.value->'model_id'))
        from jsonb_each(coalesce(g.result#>'{active_model,targets}','{}'::jsonb)) t),'{}'::jsonb))))
  from triovist_listing_python_private.groups g
  join triovist_listing_python_private.runs r on r.id=g.run_id
  where g.group_id=p_group_id and r.finished_at is not null and g.result is not null
    and (p_cutoff is null or (r.source_at<=p_cutoff and r.finished_at<=p_cutoff))
  order by r.source_at desc,r.finished_at desc limit 1
$$;

create function triovist_listing_python_private.owner_read(p_group_id text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare response jsonb;
begin
  if not triovist_listing_ai.owner_allowed() then
    raise exception 'listing_python_owner_only' using errcode='42501';
  end if;
  if coalesce(p_group_id,'') !~ '^[0-9a-f]{32}$' then return null; end if;
  response:=triovist_listing_python_private.read_model(p_group_id,null);
  return coalesce(response,jsonb_build_object('status','awaiting_calculation','model',null));
end
$$;

create function triovist_listing_python_private.service_read(p_group_id text,p_cutoff timestamptz)
returns jsonb language sql stable security definer set search_path=''
as $$ select triovist_listing_python_private.read_model(p_group_id,p_cutoff) $$;

create function triovist_listing_python_private.work(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_source triovist_ranking_private_v2.runs%rowtype;
  v_run triovist_listing_python_private.runs%rowtype;
  v_group triovist_listing_python_private.groups%rowtype;
  v_engine text;
  v_previous jsonb;
  v_result jsonb;
  v_total integer;
  v_saved integer;
begin
  if jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>2097152 then
    raise exception 'listing_python_invalid_payload' using errcode='22023';
  end if;
  if p_action='manifest' then
    v_engine:=coalesce(p_payload->>'engine',p_payload->>'version','ranking-python-v1');
    if v_engine !~ '^[A-Za-z0-9._-]{1,80}$' then raise exception 'listing_python_invalid_engine' using errcode='22023'; end if;
    if not exists(select 1 from triovist_listing_ai.settings where enabled) then
      raise exception 'listing_python_disabled' using errcode='42501';
    end if;
    select * into v_source from triovist_ranking_private_v2.runs where status='completed'
      order by source_at desc,id desc limit 1;
    if not found then return null; end if;
    perform pg_advisory_xact_lock(hashtext('triovist_listing_python'),hashtext(v_engine));
    insert into triovist_listing_python_private.runs(research_run_id,source_at,engine)
      values(v_source.id,v_source.source_at,v_engine) on conflict(research_run_id,engine) do nothing;
    select * into strict v_run from triovist_listing_python_private.runs
      where research_run_id=v_source.id and engine=v_engine;
    insert into triovist_listing_python_private.groups(run_id,group_id,category,subgroup)
      select v_run.id,j.group_id,j.category,j.subgroup from triovist_ranking_private_v2.jobs j
      where j.run_id=v_source.id on conflict do nothing;
    select count(*) into v_total from triovist_listing_python_private.groups where run_id=v_run.id;
    return jsonb_build_object('run_id',v_run.id,'source_at',v_run.source_at,'finished_at',v_run.finished_at,'total',v_total,
      'groups',coalesce((select jsonb_agg(jsonb_build_object('group_id',group_id,'category',category,'subgroup',subgroup)
        order by category,subgroup) from triovist_listing_python_private.groups
        where run_id=v_run.id and result is null),'[]'::jsonb));
  end if;
  select * into v_run from triovist_listing_python_private.runs where id=(p_payload->>'run_id')::uuid;
  if not found then raise exception 'listing_python_run_missing' using errcode='P0002'; end if;
  if p_action='finish' then
    select count(*),count(result) into v_total,v_saved from triovist_listing_python_private.groups where run_id=v_run.id;
    if v_total>0 and v_total=v_saved then
      update triovist_listing_python_private.runs set finished_at=coalesce(finished_at,clock_timestamp()) where id=v_run.id;
    end if;
    return jsonb_build_object('status',case when v_total>0 and v_total=v_saved then 'completed' else 'partial' end,
      'total',v_total,'saved',v_saved,'qualified',(select count(*) from triovist_listing_python_private.groups
        where run_id=v_run.id and result->>'status'='model_qualified'));
  end if;
  select * into v_group from triovist_listing_python_private.groups
    where run_id=v_run.id and group_id=p_payload->>'group_id';
  if not found then raise exception 'listing_python_group_missing' using errcode='P0002'; end if;
  if p_action='input' then
    select g.result->'active_model' into v_previous from triovist_listing_python_private.groups g
      join triovist_listing_python_private.runs r on r.id=g.run_id
      where g.group_id=v_group.group_id and g.result is not null and r.finished_at is not null
        and r.source_at<=v_run.source_at and r.id<>v_run.id
      order by r.source_at desc,r.finished_at desc limit 1;
    return jsonb_build_object('snapshot',triovist_ranking_worker_private.strategy_input(v_group.category,v_group.subgroup,v_run.source_at),
      'previous',v_previous,'source_at',v_run.source_at);
  elsif p_action='publish' then
    v_result:=p_payload->'result';
    if p_payload->>'source_at' is null or (p_payload->>'source_at')::timestamptz<>v_run.source_at
      or jsonb_typeof(v_result) is distinct from 'object' or v_result->>'group_id' is distinct from v_group.group_id
      or coalesce(v_result->>'status','') not in ('model_qualified','baseline_preferred','insufficient_data','validation_pending')
      or jsonb_typeof(v_result->'active_model') is distinct from 'object'
      or jsonb_typeof(v_result->'metrics') is distinct from 'object'
      or jsonb_typeof(v_result->'quality') is distinct from 'object'
      or jsonb_typeof(v_result#>'{active_model,targets}') is distinct from 'object'
      then raise exception 'listing_python_invalid_result' using errcode='22023'; end if;
    update triovist_listing_python_private.groups set result=v_result,published_at=clock_timestamp()
      where run_id=v_run.id and group_id=v_group.group_id and result is null;
    return jsonb_build_object('status',case when found then 'saved' else 'unchanged' end);
  end if;
  raise exception 'listing_python_invalid_action' using errcode='22023';
end
$$;

create function public.triovist_listing_python_v1(p_action text,p_payload jsonb)
returns jsonb language sql set search_path=''
as $$ select triovist_listing_python_private.work(p_action,p_payload) $$;
create function public.triovist_listing_python_read_v1(p_group_id text)
returns jsonb language sql stable set search_path=''
as $$ select triovist_listing_python_private.owner_read(p_group_id) $$;
create function public.triovist_listing_python_service_read_v1(p_group_id text,p_cutoff timestamptz)
returns jsonb language sql stable set search_path=''
as $$ select triovist_listing_python_private.service_read(p_group_id,p_cutoff) $$;
revoke all on function public.triovist_listing_python_v1(text,jsonb),public.triovist_listing_python_read_v1(text),
  public.triovist_listing_python_service_read_v1(text,timestamptz) from public,anon,authenticated,service_role;
revoke all on all functions in schema triovist_listing_python_private from public,anon,authenticated,service_role;
grant execute on function public.triovist_listing_python_v1(text,jsonb),
  public.triovist_listing_python_service_read_v1(text,timestamptz),
  triovist_listing_python_private.work(text,jsonb),triovist_listing_python_private.service_read(text,timestamptz) to service_role;
grant execute on function public.triovist_listing_python_read_v1(text),
  triovist_listing_python_private.owner_read(text) to authenticated;
