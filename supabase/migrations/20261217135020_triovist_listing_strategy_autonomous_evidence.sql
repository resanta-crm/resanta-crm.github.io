-- Keep historical approvals; expose current evidence and reject approvals of stale or observational actions.
set local lock_timeout='3s';
do $preflight$
begin
  if not exists (select 1 from pg_proc where oid='triovist_strategy_private_v1.owner_action(text,uuid,jsonb)'::regprocedure and md5(prosrc) in ('1a2f039bbc1bc8966b2b96a77c4527b4','8f56332d7e3db1eb241dd6e91c9234f8'))
    or not exists (select 1 from pg_proc where oid='triovist_strategy_private_v1.owner_read(text,text)'::regprocedure and md5(prosrc) in ('876e7dc5b57a2da406f4be70cf7fbd5a','6fe17b8ae3e11808c5bdf94e16703e00')) then
    raise exception 'listing_strategy_autonomous_unexpected_version';
  end if;
end
$preflight$;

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
  v_target_count integer;
  v_budget numeric(12,2):=0;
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

  if p_kind in ('create','start') and v_details ? 'target_count' and v_details->'target_count'<>'null'::jsonb then
    if jsonb_typeof(v_details->'target_count') is distinct from 'number'
      or v_details->>'target_count' !~ '^[1-9][0-9]{0,2}$' then
      raise exception 'strategy_invalid_target_count' using errcode='22023';
    end if;
    v_target_count := (v_details->>'target_count')::integer;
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
      or (v_details ? 'budget_byn' and (
        jsonb_typeof(v_details->'budget_byn') is distinct from 'number'
        or v_details->>'budget_byn' !~ '^[0-9]{1,10}([.][0-9]{1,2})?$'
      )) then
      raise exception 'strategy_invalid_plan' using errcode='22023';
    end if;
    if v_details ? 'budget_byn' then
      v_budget := (v_details->>'budget_byn')::numeric;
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
    if v_target_count>cardinality(v_skus) then
      raise exception 'strategy_invalid_target_count' using errcode='22023';
    end if;

    insert into triovist_strategy_private_v1.plans(
      owner_id,group_id,category,subgroup,title,sku_mode,skus,target_rank,duration_days,target_count,budget_byn
    ) values (v_owner,v_details->>'group_id',v_category,v_subgroup,null,v_details->>'sku_mode',v_skus,
      (v_details->>'target_rank')::integer,(v_details->>'duration_days')::integer,v_target_count,v_budget)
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
      v_target_count:=coalesce(v_target_count,v_plan.target_count);
      if v_target_count>cardinality(v_plan.skus) then
        raise exception 'strategy_invalid_target_count' using errcode='22023';
      end if;
      update triovist_strategy_private_v1.plans set status='active',started_at=v_now,duration_days=v_duration,
        target_count=v_target_count,ends_at=v_now+make_interval(days=>v_duration) where id=p_plan_id returning * into v_plan;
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
      select c.id,a.value into v_checkpoint_id,v_action from (
        select z.id,z.actions from triovist_strategy_private_v1.checkpoints z
        where z.plan_id=p_plan_id and z.owner_id=v_owner order by z.observed_at desc,z.id desc limit 1
      ) c cross join lateral jsonb_array_elements(c.actions) a(value)
      where a.value->>'id'=v_action_id;
      if not found then raise exception 'strategy_action_not_current' using errcode='P0002'; end if;
      if v_action->>'kind'='monitoring' or v_action->'requires_approval' is distinct from 'true'::jsonb then
        raise exception 'strategy_action_observation_only' using errcode='23505';
      end if;
      if v_action#>>'{evidence,card_at}' is null
        or (v_action#>>'{evidence,card_at}')::timestamptz not between v_now-interval '24 hours' and v_now then
        raise exception 'strategy_action_evidence_stale' using errcode='23505';
      end if;
      if v_action->>'kind'='availability' and (
        v_action#>>'{evidence,stock,warehouse}' is distinct from 'partner_stock_free'
        or coalesce((v_action#>>'{evidence,stock,quantity}')::numeric,0)<=0
        or v_action#>>'{evidence,stock,observed_at}' is null
        or (v_action#>>'{evidence,stock,observed_at}')::timestamptz not between v_now-interval '24 hours' and v_now
        or v_action#>>'{evidence,stock,snapshot_date}' is null
        or (v_action#>>'{evidence,stock,snapshot_date}')::date not between (v_now at time zone 'Europe/Minsk')::date-1 and (v_now at time zone 'Europe/Minsk')::date
        or v_action#>>'{evidence,availability_state}' is distinct from 'out'
        or v_action#>>'{evidence,delivery_region}' is distinct from 'minsk'
        or coalesce((v_action#>>'{evidence,delivery_days}')::numeric,0)<=0
      ) then
        raise exception 'strategy_action_evidence_stale' using errcode='23505';
      end if;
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

create or replace function triovist_strategy_private_v1.owner_read(p_view text,p_id text)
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
        case r.kind when 'apply' then 'applied' when 'approve' then 'approved' else 'proposed' end,
        'applied_at',r.applied_at,'evidence_current',a.value is not null,
        'requires_approval',coalesce(a.value->'requires_approval'='true'::jsonb,false)) as value,
        a.ord,coalesce(r.action_id,a.value->>'id') as id
      from current_actions a full join recorded r on r.action_id=a.value->>'id'
    ) select coalesce(jsonb_agg(d.value order by d.ord nulls last,d.id),'[]'::jsonb) into v_actions from display d;
    return jsonb_build_object('experiment',v_detail->'plan','recommendations',v_actions,
      'products',coalesce(v_summary->'products','[]'::jsonb),'metrics',coalesce(v_summary->'metrics','{}'::jsonb),
      'observations',coalesce(v_summary->'observations','[]'::jsonb),'trends',coalesce(v_summary->'trends','[]'::jsonb),
      'baseline',v_summary->'baseline','result',v_detail#>'{checkpoints,0,result}','next_experiment',v_summary->'next_experiment',
      'research_run_id',v_summary->'research_run_id','hourly_source_at',v_summary->'hourly_source_at',
      'intraday',v_summary->'intraday','commercial',v_summary->'commercial',
      'daily_summary',v_summary->'daily_summary','python_model',v_summary->'python_model',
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
