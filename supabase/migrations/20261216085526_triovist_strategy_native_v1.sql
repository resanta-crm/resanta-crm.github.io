set local lock_timeout='3s';
set local statement_timeout='60s';

create schema triovist_strategy_private_v1;
revoke all on schema triovist_strategy_private_v1 from public,anon,authenticated,service_role;
grant usage on schema triovist_strategy_private_v1 to authenticated,service_role;
alter default privileges in schema triovist_strategy_private_v1 revoke execute on functions from public;

create table triovist_strategy_private_v1.plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  group_id text not null check(group_id ~ '^[0-9a-f]{32}$'),
  category text not null,
  subgroup text not null,
  title text check(length(btrim(title)) between 1 and 160),
  sku_mode text not null check(sku_mode in ('all','selected')),
  skus text[] not null check(cardinality(skus) between 1 and 500),
  target_rank integer not null check(target_rank between 1 and 120),
  duration_days integer not null check(duration_days between 1 and 365),
  budget_byn integer not null default 0 check(budget_byn=0),
  status text not null default 'draft' check(status in ('draft','active','stopped','completed')),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  ends_at timestamptz,
  finished_at timestamptz,
  last_checked_at timestamptz,
  next_check_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  last_error_code text check(last_error_code ~ '^[a-z0-9_]{1,48}$'),
  unique(id,owner_id),
  check((lease_token is null)=(lease_until is null)),
  check((started_at is null)=(ends_at is null)),
  check(
    (status='draft' and started_at is null and finished_at is null) or
    (status='active' and started_at is not null and finished_at is null) or
    (status='stopped' and finished_at is not null) or
    (status='completed' and started_at is not null and finished_at is not null)
  )
);
create index listing_strategy_owner_recent
  on triovist_strategy_private_v1.plans(owner_id,created_at desc,id);
create index listing_strategy_watch_plans
  on triovist_strategy_private_v1.plans(next_check_at,created_at,id) where status in ('draft','active');

create table triovist_strategy_private_v1.checkpoints (
  id bigint generated always as identity primary key,
  plan_id uuid not null,
  owner_id uuid not null,
  checkpoint_key text not null,
  observed_at timestamptz not null,
  created_at timestamptz not null default now(),
  summary jsonb not null check(jsonb_typeof(summary)='object'),
  evidence jsonb not null check(jsonb_typeof(evidence) in ('array','object')),
  actions jsonb not null check(jsonb_typeof(actions)='array'),
  result jsonb check(result is null or jsonb_typeof(result)='object'),
  foreign key(plan_id,owner_id) references triovist_strategy_private_v1.plans(id,owner_id),
  unique(plan_id,checkpoint_key),
  unique(id,plan_id,owner_id)
);
create index listing_strategy_plan_checkpoints
  on triovist_strategy_private_v1.checkpoints(plan_id,observed_at desc,id desc);

create table triovist_strategy_private_v1.events (
  id bigint generated always as identity primary key,
  plan_id uuid not null,
  owner_id uuid not null,
  request_id uuid,
  actor text not null check(actor in ('owner','worker')),
  kind text not null check(kind in ('create','start','stop','complete','approve','apply')),
  action_id text,
  checkpoint_id bigint,
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb check(jsonb_typeof(details)='object'),
  foreign key(plan_id,owner_id) references triovist_strategy_private_v1.plans(id,owner_id),
  foreign key(checkpoint_id,plan_id,owner_id) references triovist_strategy_private_v1.checkpoints(id,plan_id,owner_id),
  unique(owner_id,request_id),
  check((actor='owner')=(request_id is not null)),
  check((kind in ('approve','apply'))=(action_id is not null)),
  check((kind='apply')=(applied_at is not null))
);
create unique index listing_strategy_unique_action_events
  on triovist_strategy_private_v1.events(plan_id,kind,action_id) where action_id is not null;
create index listing_strategy_plan_events
  on triovist_strategy_private_v1.events(plan_id,id desc);

alter table triovist_strategy_private_v1.plans enable row level security;
alter table triovist_strategy_private_v1.checkpoints enable row level security;
alter table triovist_strategy_private_v1.events enable row level security;
revoke all on all tables in schema triovist_strategy_private_v1 from public,anon,authenticated,service_role;
revoke all on all sequences in schema triovist_strategy_private_v1 from public,anon,authenticated,service_role;

create function triovist_strategy_private_v1.plan_json(p triovist_strategy_private_v1.plans)
returns jsonb language sql stable set search_path=''
as $$
  select to_jsonb(p)-'owner_id'-'lease_token'-'lease_until' ||
    jsonb_build_object('title',coalesce(p.title,p.subgroup||' · ТОП-'||p.target_rank::text));
$$;

create function triovist_strategy_private_v1.catalog(p_group_id text)
returns table(sku text,product_name text,category text,subgroup text)
language sql stable set search_path=''
as $$
  select c.sku,coalesce(min(nullif(btrim(c.product_name),'')),c.sku),c.category,c.subgroup
  from triovist_listing_ai.source_rows() c
  where triovist_ranking_private_v2.group_id(c.category,c.subgroup)=p_group_id
    and length(c.sku) between 1 and 120
  group by c.sku,c.category,c.subgroup;
$$;

create or replace function triovist_strategy_private_v1.owner_action(p_kind text,p_plan_id uuid,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_owner uuid := auth.uid();
  v_now timestamptz;
  v_request uuid;
  v_details jsonb;
  v_plan triovist_strategy_private_v1.plans%rowtype;
  v_event triovist_strategy_private_v1.events%rowtype;
  v_category text;
  v_subgroup text;
  v_catalog text[];
  v_skus text[];
  v_duration integer;
  v_checkpoint_id bigint;
  v_action_id text;
  v_action jsonb;
  v_applied_at timestamptz;
begin
  if v_owner is null or triovist_listing_ai.owner_allowed() is distinct from true then
    raise exception 'strategy_owner_only' using errcode='42501';
  end if;
  if p_kind is null or p_kind not in ('create','start','stop','approve','apply')
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>65536 then
    raise exception 'strategy_invalid_request' using errcode='22023';
  end if;
  v_request := (p_payload->>'request_id')::uuid;
  v_details := p_payload-'request_id';
  if p_kind='create' and v_details->>'sku_mode'='all' then v_details := v_details-'skus'; end if;
  if v_request is null or (p_kind='create')<>(p_plan_id is null) or v_details ? 'action' then
    raise exception 'strategy_invalid_request' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(v_owner::text),hashtext(v_request::text));
  select * into v_event from triovist_strategy_private_v1.events where owner_id=v_owner and request_id=v_request;
  if found then
    if v_event.kind<>p_kind or (p_plan_id is not null and v_event.plan_id<>p_plan_id)
      or v_event.details-'action' is distinct from v_details then
      raise exception 'strategy_request_conflict' using errcode='23505';
    end if;
    select * into strict v_plan from triovist_strategy_private_v1.plans
    where id=v_event.plan_id and owner_id=v_owner;
    return jsonb_build_object('plan',triovist_strategy_private_v1.plan_json(v_plan),
      'event',to_jsonb(v_event)-'owner_id','reused',true);
  end if;

  if p_kind='create' then
    if coalesce(v_details->>'group_id','') !~ '^[0-9a-f]{32}$'
      or coalesce(v_details->>'sku_mode','') not in ('all','selected')
      or jsonb_typeof(v_details->'target_rank') is distinct from 'number'
      or coalesce(v_details->>'target_rank','') !~ '^[0-9]{1,3}$'
      or jsonb_typeof(v_details->'duration_days') is distinct from 'number'
      or coalesce(v_details->>'duration_days','') !~ '^[0-9]{1,3}$'
      or (v_details->>'sku_mode'='selected' and jsonb_typeof(v_details->'skus') is distinct from 'array') then
      raise exception 'strategy_invalid_plan' using errcode='22023';
    end if;
    if (v_details->>'target_rank')::integer not between 1 and 120
      or (v_details->>'duration_days')::integer not between 1 and 365
      or v_details ? 'title'
      or (v_details ? 'budget_byn' and v_details->>'budget_byn' is distinct from '0') then
      raise exception 'strategy_invalid_plan' using errcode='22023';
    end if;
    select min(c.category),min(c.subgroup),array_agg(c.sku order by c.sku collate "C")
    into v_category,v_subgroup,v_catalog from triovist_strategy_private_v1.catalog(v_details->>'group_id') c;
    if v_catalog is null then raise exception 'strategy_group_not_found' using errcode='P0002'; end if;
    if v_details->>'sku_mode'='all' then
      v_skus := v_catalog;
    else
      if jsonb_array_length(v_details->'skus') not between 1 and 500 or exists (
        select 1 from jsonb_array_elements(v_details->'skus') s(value)
        where jsonb_typeof(s.value) is distinct from 'string' or not ((s.value#>>'{}')=any(v_catalog))
      ) then
        raise exception 'strategy_invalid_sku' using errcode='22023';
      end if;
      select array_agg(distinct s.value collate "C" order by s.value collate "C") into v_skus
      from jsonb_array_elements_text(v_details->'skus') s(value);
      if cardinality(v_skus)<>jsonb_array_length(v_details->'skus') then
        raise exception 'strategy_duplicate_sku' using errcode='22023';
      end if;
    end if;
    if cardinality(v_skus)>500 then raise exception 'strategy_invalid_plan' using errcode='22023'; end if;

    insert into triovist_strategy_private_v1.plans(owner_id,group_id,category,subgroup,title,sku_mode,skus,target_rank,duration_days)
    values (v_owner,v_details->>'group_id',v_category,v_subgroup,null,v_details->>'sku_mode',v_skus,
      (v_details->>'target_rank')::integer,(v_details->>'duration_days')::integer)
    returning * into v_plan;
  else
    select * into v_plan from triovist_strategy_private_v1.plans where id=p_plan_id and owner_id=v_owner for update;
    if not found then raise exception 'strategy_plan_not_found' using errcode='P0002'; end if;
    v_now := date_trunc('milliseconds',clock_timestamp());

    case p_kind
    when 'start' then
      if v_details->'confirm' is distinct from 'true'::jsonb then
        raise exception 'strategy_confirmation_required' using errcode='22023';
      end if;
      v_duration := v_plan.duration_days;
      if v_details ? 'duration_days' then
        if jsonb_typeof(v_details->'duration_days') is distinct from 'number'
          or coalesce(v_details->>'duration_days','') !~ '^[0-9]{1,3}$' then
          raise exception 'strategy_invalid_plan' using errcode='22023';
        end if;
        v_duration := (v_details->>'duration_days')::integer;
        if v_duration not between 1 and 365 then raise exception 'strategy_invalid_plan' using errcode='22023'; end if;
      end if;
      if v_plan.status<>'draft' then raise exception 'strategy_transition_conflict' using errcode='23505'; end if;
      update triovist_strategy_private_v1.plans set status='active',started_at=v_now,duration_days=v_duration,
        ends_at=v_now+make_interval(days=>v_duration) where id=p_plan_id returning * into v_plan;
    when 'stop' then
      if v_plan.status not in ('draft','active') then raise exception 'strategy_transition_conflict' using errcode='23505'; end if;
      update triovist_strategy_private_v1.plans set status='stopped',finished_at=v_now
      where id=p_plan_id returning * into v_plan;
    when 'approve' then
      if v_plan.status not in ('draft','active') or (v_plan.ends_at is not null and v_now>=v_plan.ends_at) then
        raise exception 'strategy_transition_conflict' using errcode='23505';
      end if;
      v_action_id := v_details->>'action_id';
      if coalesce(v_action_id,'') !~ '^[a-zA-Z0-9._:/-]{1,160}$' then
        raise exception 'strategy_invalid_action' using errcode='22023';
      end if;
      select c.id,a.value into v_checkpoint_id,v_action from triovist_strategy_private_v1.checkpoints c
      cross join lateral jsonb_array_elements(c.actions) a(value)
      where c.plan_id=p_plan_id and c.owner_id=v_owner and a.value->>'id'=v_action_id
      order by c.observed_at desc,c.id desc limit 1;
      if not found then raise exception 'strategy_action_not_found' using errcode='P0002'; end if;
      if v_action->>'kind'='monitoring' then raise exception 'strategy_action_observation_only' using errcode='23505'; end if;
    when 'apply' then
      if v_plan.status<>'active' then raise exception 'strategy_transition_conflict' using errcode='23505'; end if;
      v_action_id := v_details->>'action_id';
      if coalesce(v_action_id,'') !~ '^[a-zA-Z0-9._:/-]{1,160}$'
        or coalesce(v_details->>'applied_at','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
        or (v_details ? 'note' and jsonb_typeof(v_details->'note') not in ('string','null'))
        or octet_length(coalesce(v_details->>'note',''))>1500 then
        raise exception 'strategy_invalid_application' using errcode='22023';
      end if;
      v_applied_at := (v_details->>'applied_at')::timestamptz;
      select * into v_event from triovist_strategy_private_v1.events
      where owner_id=v_owner and plan_id=p_plan_id and kind='approve' and action_id=v_action_id;
      if not found then raise exception 'strategy_approval_required' using errcode='23505'; end if;
      if v_applied_at<greatest(v_event.created_at,v_plan.started_at) or v_applied_at>v_now or v_applied_at>v_plan.ends_at then
        raise exception 'strategy_invalid_application_time' using errcode='22023';
      end if;
      v_checkpoint_id := v_event.checkpoint_id;
      v_action := v_event.details->'action';
      if v_action->>'kind'='monitoring' then raise exception 'strategy_action_observation_only' using errcode='23505'; end if;
    end case;
    update triovist_strategy_private_v1.plans set next_check_at=v_now,lease_token=null,lease_until=null,last_error_code=null
    where id=p_plan_id returning * into v_plan;
  end if;

  insert into triovist_strategy_private_v1.events(
    plan_id,owner_id,request_id,actor,kind,action_id,checkpoint_id,applied_at,details,created_at
  ) values (v_plan.id,v_owner,v_request,'owner',p_kind,v_action_id,v_checkpoint_id,v_applied_at,
    case when v_action is null then v_details else v_details||jsonb_build_object('action',v_action) end,
    coalesce(v_now,date_trunc('milliseconds',clock_timestamp())))
  returning * into v_event;
  return jsonb_build_object('plan',triovist_strategy_private_v1.plan_json(v_plan),
    'event',to_jsonb(v_event)-'owner_id','reused',false);
end;
$$;

create function triovist_strategy_private_v1.plan_detail(p triovist_strategy_private_v1.plans,p_checkpoint_limit integer)
returns jsonb language sql stable set search_path=''
as $$
  select jsonb_build_object(
    'plan',triovist_strategy_private_v1.plan_json(p),
    'events',coalesce((
      select jsonb_agg(to_jsonb(e)-'owner_id' order by e.id desc)
      from triovist_strategy_private_v1.events e where e.plan_id=p.id and e.owner_id=p.owner_id
    ),'[]'::jsonb),
    'checkpoints',coalesce((
      select jsonb_agg(to_jsonb(c)-'owner_id' order by c.observed_at desc,c.id desc)
      from (select d.* from triovist_strategy_private_v1.checkpoints d where d.plan_id=p.id and d.owner_id=p.owner_id
        order by d.observed_at desc,d.id desc limit p_checkpoint_limit) c
    ),'[]'::jsonb));
$$;

create function triovist_strategy_private_v1.owner_read(p_view text,p_id text)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  v_owner uuid:=auth.uid();
  v_plan triovist_strategy_private_v1.plans%rowtype;
  v_detail jsonb;
  v_summary jsonb;
  v_actions jsonb;
  v_result jsonb;
begin
  if v_owner is null or triovist_listing_ai.owner_allowed() is distinct from true then
    raise exception 'strategy_owner_only' using errcode='42501';
  end if;
  if p_view='list' then
    select jsonb_build_object('experiments',coalesce(jsonb_agg(triovist_strategy_private_v1.plan_json(p)
      order by p.created_at desc,p.id),'[]'::jsonb)) into v_result
    from triovist_strategy_private_v1.plans p where p.owner_id=v_owner;
    return v_result;
  elsif p_view='catalog' then
    if coalesce(p_id,'') !~ '^[0-9a-f]{32}$' then return '{"items":[]}'::jsonb; end if;
    select jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('sku',c.sku,'product_name',c.product_name)
      order by c.sku collate "C"),'[]'::jsonb)) into v_result
    from triovist_strategy_private_v1.catalog(p_id) c;
    return v_result;
  elsif p_view in ('detail','experiment') then
    if coalesce(p_id,'') !~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$' then return null; end if;
    select * into v_plan from triovist_strategy_private_v1.plans p where p.id=p_id::uuid and p.owner_id=v_owner;
    if not found then return null; end if;
    v_detail:=triovist_strategy_private_v1.plan_detail(v_plan,1);
    v_summary:=v_detail#>'{checkpoints,0,summary}';
    with current_actions as (
      select a.value,a.ord from jsonb_array_elements(coalesce(v_detail#>'{checkpoints,0,actions}','[]'))
      with ordinality as a(value,ord)
    ), recorded as (
      select distinct on (e.action_id) e.action_id,e.kind,e.details->'action' as value,e.applied_at
      from triovist_strategy_private_v1.events e where e.plan_id=v_plan.id and e.owner_id=v_owner and e.kind in ('approve','apply')
      order by e.action_id,e.id desc
    ), display as (
      select coalesce(r.value,a.value)||jsonb_build_object('status',
        case r.kind when 'apply' then 'applied' when 'approve' then 'approved' else 'proposed' end,'applied_at',r.applied_at) as value,
        a.ord,coalesce(r.action_id,a.value->>'id') as id
      from current_actions a full join recorded r on r.action_id=a.value->>'id'
    ) select coalesce(jsonb_agg(d.value order by d.ord nulls last,d.id),'[]'::jsonb) into v_actions from display d;
    return jsonb_build_object('experiment',v_detail->'plan','recommendations',v_actions,
      'products',coalesce(v_summary->'products','[]'::jsonb),'metrics',coalesce(v_summary->'metrics','{}'::jsonb),
      'observations',coalesce(v_summary->'observations','[]'::jsonb),'trends',coalesce(v_summary->'trends','[]'::jsonb),
      'baseline',v_summary->'baseline','result',v_detail#>'{checkpoints,0,result}','next_experiment',v_summary->'next_experiment',
      'research_run_id',v_summary->'research_run_id','hourly_source_at',v_summary->'hourly_source_at',
      'intraday',v_summary->'intraday','commercial',v_summary->'commercial',
      'history',coalesce((select jsonb_agg(e.value||jsonb_build_object('detail',e.value#>>'{details,note}') order by e.ord)
        from jsonb_array_elements(v_detail->'events') with ordinality e(value,ord)),'[]'::jsonb),
      'checkpoints',coalesce((select jsonb_agg(jsonb_build_object(
        'observed_at',c.observed_at,'created_at',c.created_at,'metrics',coalesce(c.summary->'metrics','{}'::jsonb),'result',c.result
        ) order by c.observed_at desc,c.id desc) from (
          select z.id,z.observed_at,z.created_at,z.summary,z.result from triovist_strategy_private_v1.checkpoints z
          where z.plan_id=v_plan.id and z.owner_id=v_owner order by z.observed_at desc,z.id desc limit 24
        ) c),'[]'::jsonb));
  end if;
  raise exception 'strategy_unknown_view' using errcode='22023';
end;
$$;

create function triovist_strategy_private_v1.has_due()
returns boolean language sql stable security definer set search_path=''
as $$
  select exists (
    select 1 from triovist_strategy_private_v1.plans p join triovist_listing_ai.settings s on s.enabled and s.owner_id=p.owner_id
    where p.status in ('draft','active') and p.next_check_at<=statement_timestamp()
      and (p.lease_until is null or p.lease_until<=statement_timestamp())
  );
$$;

create function triovist_strategy_private_v1.worker(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_now timestamptz:=clock_timestamp();
  v_id uuid;
  v_token uuid;
  v_plan triovist_strategy_private_v1.plans%rowtype;
  v_checkpoint triovist_strategy_private_v1.checkpoints%rowtype;
  v_group_id text;
  v_limit integer;
  v_cutoff timestamptz;
  v_key text;
  v_observed timestamptz;
  v_summary jsonb;
  v_evidence jsonb;
  v_actions jsonb;
  v_result jsonb;
  v_error text;
  v_action_count integer;
  v_distinct_count integer;
begin
  if current_setting('role',true) is distinct from 'service_role' then
    raise exception 'strategy_worker_only' using errcode='42501';
  end if;
  if p_action is null or p_action not in ('watch','checkpoint','touch','failure','handoff','feedback')
    or jsonb_typeof(p_payload) is distinct from 'object' or octet_length(p_payload::text)>1410000 then
    raise exception 'strategy_invalid_worker_request' using errcode='22023';
  end if;
  if p_action='watch' then
    if p_payload ? 'limit' and coalesce(p_payload->>'limit','') !~ '^[12]$' then
      raise exception 'strategy_invalid_worker_limit' using errcode='22023';
    end if;
    v_limit:=coalesce((p_payload->>'limit')::integer,2);
    with due as (
      select p.id from triovist_strategy_private_v1.plans p
      join triovist_listing_ai.settings s on s.enabled and s.owner_id=p.owner_id
      where p.status in ('draft','active') and p.next_check_at<=v_now
        and (p.lease_until is null or p.lease_until<=v_now)
      order by p.next_check_at,p.created_at,p.id limit v_limit for update of p skip locked
    ), claimed as (
      update triovist_strategy_private_v1.plans p set lease_token=gen_random_uuid(),lease_until=v_now+interval '120 seconds'
      from due where p.id=due.id returning p as plan
    ) select jsonb_build_object('plans',coalesce(jsonb_agg(
      triovist_strategy_private_v1.plan_detail(c.plan,2)||jsonb_build_object('lease_token',(c.plan).lease_token)
      order by (c.plan).next_check_at,(c.plan).created_at,(c.plan).id),'[]'::jsonb)) into v_result from claimed c;
    return v_result;
  elsif p_action='handoff' then
    v_group_id:=p_payload->>'group_id';
    if coalesce(v_group_id,'') !~ '^[0-9a-f]{32}$' or
      coalesce(p_payload->>'cutoff','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' then
      raise exception 'strategy_invalid_handoff_scope' using errcode='22023';
    end if;
    v_cutoff:=(p_payload->>'cutoff')::timestamptz;
    if v_cutoff>v_now+interval '60 seconds' then raise exception 'strategy_invalid_handoff_scope' using errcode='22023'; end if;
    with latest as (
      select r.id,r.source_at,r.finished_at from triovist_ranking_private_v2.runs r
      where r.status='completed' and r.source_at<=v_cutoff and r.finished_at<=v_cutoff
        and exists(select 1 from triovist_listing_ai.settings s where s.enabled)
      order by coalesce(r.source_key,'') like 'seed:%',r.source_at desc,r.id desc limit 1
    ) select jsonb_build_object('run_id',l.id,'source_at',l.source_at,'available_at',l.finished_at,
      'hypotheses',coalesce((select jsonb_agg(h||jsonb_build_object(
        'group_id',j.group_id,'category',j.category,'subgroup',j.subgroup,'usage','association_only') order by h->>'factor')
        from triovist_ranking_private_v2.jobs j join triovist_ranking_private_v2.results x on x.job_id=j.id
        cross join lateral jsonb_array_elements(x.hypotheses) h
        where j.run_id=l.id and j.group_id=v_group_id and h->>'status'='probable'),'[]'::jsonb)) into v_result
    from (select true) singleton left join latest l on true;
    return v_result;
  elsif p_action='feedback' then
    v_group_id:=p_payload->>'group_id';
    if (v_group_id is not null and v_group_id !~ '^[0-9a-f]{32}$') or
      (p_payload ? 'limit' and (coalesce(p_payload->>'limit','') !~ '^[0-9]{1,2}$' or (p_payload->>'limit')::integer not between 1 and 50)) then
      raise exception 'strategy_invalid_feedback_scope' using errcode='22023';
    end if;
    v_limit:=coalesce((p_payload->>'limit')::integer,20);
    select jsonb_build_object('items',coalesce(jsonb_agg(f.payload order by f.finished_at desc,f.id),'[]'::jsonb)) into v_result
    from (select p.id,p.finished_at,jsonb_build_object('experiment_id',p.id,'group_id',p.group_id,'finished_at',p.finished_at,
      'kind','strategy_pilot','usage','association_only','status',c.result->'status','experiment_status',p.status,
      'factor',c.result->'factor','sku',c.result->'sku',
      'applied_at',c.result->'applied_at','before',c.result->'before','after',c.result->'after','controls',coalesce(c.result->'controls','[]'::jsonb),
      'observed_change',c.result->'observed_change','adjusted_change',c.result->'adjusted_change','reason',c.result->'reason') payload
      from triovist_strategy_private_v1.plans p join triovist_listing_ai.settings s on s.enabled and s.owner_id=p.owner_id
      cross join lateral (select c.result from triovist_strategy_private_v1.checkpoints c
        where c.plan_id=p.id and c.owner_id=p.owner_id and c.result is not null order by c.observed_at desc,c.id desc limit 1) c
      where p.status in ('completed','stopped') and (v_group_id is null or p.group_id=v_group_id) and c.result->'applied_at' is not null
        and c.result->'applied_at'<>'null'::jsonb and c.result->>'usage'='association_only'
      order by p.finished_at desc,p.id limit v_limit) f;
    return v_result;
  end if;

  v_id:=(p_payload->>'plan_id')::uuid;
  v_token:=(p_payload->>'lease_token')::uuid;
  if v_id is null then raise exception 'strategy_invalid_worker_plan' using errcode='22023'; end if;
  select p.* into v_plan from triovist_strategy_private_v1.plans p
  join triovist_listing_ai.settings s on s.enabled and s.owner_id=p.owner_id where p.id=v_id for update of p;
  if not found then return jsonb_build_object('status','unavailable','checkpoint',null,'reused',false); end if;
  v_now:=clock_timestamp();
  if p_action='checkpoint' then
    v_key:=p_payload->>'checkpoint_key';
    if coalesce(v_key,'') !~ '^[a-zA-Z0-9._:/-]{1,160}$' then
      raise exception 'strategy_invalid_checkpoint_key' using errcode='22023';
    end if;
    select * into v_checkpoint from triovist_strategy_private_v1.checkpoints c
    where c.plan_id=v_id and c.owner_id=v_plan.owner_id and c.checkpoint_key=v_key;
    if found then
      if v_token is not null and v_plan.lease_token=v_token and v_plan.lease_until>v_now and v_plan.status in ('draft','active') then
        update triovist_strategy_private_v1.plans p set last_checked_at=v_now,last_error_code=null,
          lease_token=null,lease_until=null,next_check_at=case when p.ends_at>v_now
            then least(p.ends_at,v_now+interval '15 minutes')
            when p.status='active' then v_now else v_now+interval '15 minutes' end where p.id=v_id;
      end if;
      return jsonb_build_object('status','saved','checkpoint',to_jsonb(v_checkpoint)-'owner_id','reused',true);
    end if;
  end if;
  if v_token is null or v_plan.lease_token is distinct from v_token or v_plan.lease_until<=v_now or
    v_plan.status not in ('draft','active') then
    return jsonb_build_object('status','lease_lost','checkpoint',null,'reused',false);
  end if;
  if p_action='failure' then
    v_error:=p_payload->>'code';
    if coalesce(v_error,'') !~ '^[a-z0-9_]{1,48}$' then raise exception 'strategy_invalid_worker_error' using errcode='22023'; end if;
    update triovist_strategy_private_v1.plans set lease_token=null,lease_until=null,last_error_code=v_error,
      next_check_at=v_now+interval '5 minutes' where id=v_id;
    return jsonb_build_object('status','retry_scheduled');
  elsif p_action='touch' then
    if v_plan.status='active' and v_plan.ends_at<=v_now then return jsonb_build_object('status','final_checkpoint_required'); end if;
    update triovist_strategy_private_v1.plans p set last_checked_at=v_now,last_error_code=null,lease_token=null,lease_until=null,
      next_check_at=least(p.ends_at,v_now+interval '15 minutes') where p.id=v_id;
    return jsonb_build_object('status','unchanged');
  end if;

  v_summary:=p_payload->'summary';
  v_evidence:=coalesce(p_payload->'evidence','[]'::jsonb);
  v_actions:=coalesce(p_payload->'actions','[]'::jsonb);
  v_result:=nullif(p_payload->'result','null'::jsonb);
  if coalesce(p_payload->>'observed_at','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
    or jsonb_typeof(v_summary) is distinct from 'object' or octet_length(v_summary::text)>524288
    or jsonb_typeof(v_evidence) not in ('object','array') or octet_length(v_evidence::text)>262144
    or jsonb_typeof(v_actions) is distinct from 'array' or octet_length(v_actions::text)>358400
    or (v_result is not null and (jsonb_typeof(v_result) is distinct from 'object' or octet_length(v_result::text)>262144
      or (v_result ? 'usage' and v_result->>'usage' is distinct from 'association_only'))) then
    raise exception 'strategy_invalid_checkpoint' using errcode='22023';
  end if;
  v_observed:=(p_payload->>'observed_at')::timestamptz;
  if v_observed>v_now+interval '60 seconds' or (v_plan.ends_at is not null and v_observed>v_plan.ends_at) then
    raise exception 'strategy_invalid_checkpoint_time' using errcode='22023';
  end if;
  if v_result->>'applied_at' is not null then
    if v_result->>'applied_at' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' or not exists (
      select 1 from triovist_strategy_private_v1.events e where e.plan_id=v_id and e.owner_id=v_plan.owner_id
      and e.kind='apply' and e.applied_at=(v_result->>'applied_at')::timestamptz and e.applied_at<=v_observed
      and e.details#>>'{action,kind}'=v_result->>'factor' and e.details#>>'{action,sku}'=v_result->>'sku'
    ) then raise exception 'strategy_checkpoint_without_manual_change' using errcode='22023'; end if;
  end if;
  select count(*),count(distinct a.value->>'id') into v_action_count,v_distinct_count from jsonb_array_elements(v_actions) a(value);
  if v_action_count>200 or v_action_count<>v_distinct_count or exists(
    select 1 from jsonb_array_elements(v_actions) a(value)
    where jsonb_typeof(a.value) is distinct from 'object' or coalesce(a.value->>'id','') !~ '^[a-zA-Z0-9._:/-]{1,160}$'
      or coalesce(a.value->>'kind','') not in ('availability','description','delivery','monitoring')
      or jsonb_typeof(a.value->'title') is distinct from 'string' or length(btrim(a.value->>'title')) not between 1 and 500
      or (a.value->>'sku' is not null and not (a.value->>'sku'=any(v_plan.skus)))
  ) then raise exception 'strategy_invalid_checkpoint_actions' using errcode='22023'; end if;

  insert into triovist_strategy_private_v1.checkpoints(plan_id,owner_id,checkpoint_key,observed_at,summary,evidence,actions,result)
  values(v_id,v_plan.owner_id,v_key,v_observed,v_summary,v_evidence,v_actions,v_result) returning * into v_checkpoint;
  if v_plan.status='active' and v_plan.ends_at<=v_now and v_observed>=v_plan.ends_at then
    update triovist_strategy_private_v1.plans set status='completed',finished_at=v_now,last_checked_at=v_now,
      last_error_code=null,lease_token=null,lease_until=null where id=v_id;
    insert into triovist_strategy_private_v1.events(plan_id,owner_id,actor,kind,details,created_at)
    values(v_id,v_plan.owner_id,'worker','complete',jsonb_build_object('reason','planned_window_ended'),v_now);
  else
    update triovist_strategy_private_v1.plans p set last_checked_at=v_now,last_error_code=null,lease_token=null,lease_until=null,
      next_check_at=case when p.ends_at>v_now then least(p.ends_at,v_now+interval '15 minutes')
        when p.status='active' then v_now else v_now+interval '15 minutes' end where p.id=v_id;
  end if;
  return jsonb_build_object('status','saved','checkpoint',to_jsonb(v_checkpoint)-'owner_id','reused',false);
end;
$$;

create function public.triovist_strategy_read_v1(p_view text,p_id text default null)
returns jsonb language sql stable security invoker set search_path=''
as $$ select triovist_strategy_private_v1.owner_read(p_view,p_id) $$;

create function public.triovist_strategy_action_v1(p_kind text,p_plan_id uuid,p_payload jsonb)
returns jsonb language sql security invoker set search_path=''
as $$
  select jsonb_build_object('id',r.value#>'{plan,id}','experiment',r.value->'plan','event',r.value->'event','reused',r.value->'reused')
  from triovist_strategy_private_v1.owner_action(case when p_kind='record' then 'apply' else p_kind end,p_plan_id,
    case when jsonb_typeof(p_payload) is distinct from 'object' then p_payload
      when p_kind='approve' then p_payload-'recommendation_id' ||
        jsonb_build_object('action_id',coalesce(p_payload->'action_id',p_payload->'recommendation_id'))
      when p_kind in ('record','apply') then p_payload-'recommendation_id'-'changed_at'-'detail' || jsonb_build_object(
        'action_id',coalesce(p_payload->'action_id',p_payload->'recommendation_id'),
        'applied_at',coalesce(p_payload->'applied_at',p_payload->'changed_at'), 'note',coalesce(p_payload->'note',p_payload->'detail'))
      else p_payload end
  ) r(value);
$$;

create function public.triovist_strategy_worker_v1(p_action text,p_payload jsonb default '{}')
returns jsonb language sql security invoker set search_path=''
as $$ select triovist_strategy_private_v1.worker(p_action,p_payload) $$;

revoke all on all functions in schema triovist_strategy_private_v1 from public,anon,authenticated,service_role;
revoke all on function public.triovist_strategy_read_v1(text,text),public.triovist_strategy_action_v1(text,uuid,jsonb),
  public.triovist_strategy_worker_v1(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function triovist_strategy_private_v1.owner_read(text,text),triovist_strategy_private_v1.owner_action(text,uuid,jsonb),
  public.triovist_strategy_read_v1(text,text),public.triovist_strategy_action_v1(text,uuid,jsonb) to authenticated;
grant execute on function triovist_strategy_private_v1.worker(text,jsonb),public.triovist_strategy_worker_v1(text,jsonb) to service_role;

-- Deterministic draft for the approved pilot. Leave it absent if catalog membership differs from the verified 32 items.
with seed_catalog as materialized (
  select i.sku,i.category,i.subgroup from triovist_listing_ai.source_rows() i
  where i.category='Бытовая техника' and i.subgroup='Обогреватели'
    and lower(btrim(i.product_name)) ~ '^конвектор(ы|[[:space:]]|$)' and length(i.sku) between 1 and 120
  group by i.sku,i.category,i.subgroup
), seed_group as (
  select category,subgroup,triovist_ranking_private_v2.group_id(category,subgroup) as group_id,
    array_agg(sku order by sku collate "C") as skus from seed_catalog group by category,subgroup having count(*)=32
), seeded as (
  insert into triovist_strategy_private_v1.plans(id,owner_id,group_id,category,subgroup,title,sku_mode,skus,target_rank,duration_days)
  select '5f86c24b-9470-4b6f-8136-f92dd79fc23b',s.owner_id,g.group_id,g.category,g.subgroup,'Конвекторы · ТОП-5','selected',g.skus,5,14
  from seed_group g cross join triovist_listing_ai.settings s where s.enabled
  on conflict(id) do nothing returning *
) insert into triovist_strategy_private_v1.events(plan_id,owner_id,request_id,actor,kind,details,created_at)
select p.id,p.owner_id,p.id,'owner','create',jsonb_build_object(
  'group_id',p.group_id,'sku_mode',p.sku_mode,'skus',p.skus,'target_rank',p.target_rank,'duration_days',p.duration_days),p.created_at
from seeded p;

notify pgrst,'reload schema';
