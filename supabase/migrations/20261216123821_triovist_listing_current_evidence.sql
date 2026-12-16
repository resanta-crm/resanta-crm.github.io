-- A recorded action can remain visible after it leaves the latest strategy checkpoint.
set local lock_timeout='3s';
do $preflight$
begin
  if not exists (
    select 1 from pg_catalog.pg_proc p
    where p.oid='triovist_strategy_private_v1.owner_read(text,text)'::regprocedure
      and md5(p.prosrc) in ('28719c240f3e2b9344c55924406a026f','876e7dc5b57a2da406f4be70cf7fbd5a')
  ) then
    raise exception 'listing_strategy_read_has_unexpected_version';
  end if;
end
$preflight$;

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
        'applied_at',r.applied_at,'evidence_current',a.value is not null) as value,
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
