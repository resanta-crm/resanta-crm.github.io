set local lock_timeout='3s';

-- The imported baseline is a fallback. Its export time can be newer than the
-- parser watermark of the first autonomous run over the same snapshots.
create function triovist_ranking_private_v2.reporting_run()
returns setof triovist_ranking_private_v2.runs language sql stable set search_path=''
as $$
  select r.* from triovist_ranking_private_v2.runs r
  where r.status='completed'
  order by coalesce(r.source_key,'') like 'seed:%',r.source_at desc,r.id desc
  limit 1;
$$;

revoke all on function triovist_ranking_private_v2.reporting_run()
from public,anon,authenticated,service_role;

create or replace function triovist_ranking_private_v2.view_result(p_view text,p_id text)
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

  select * into v_run from triovist_ranking_private_v2.reporting_run();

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
      order by h.is_seed,h.source_at desc,h.id desc),'[]'::jsonb)) into v_result
    from (
      select h,r.source_at,r.finished_at,r.worker_version,r.id,coalesce(r.source_key,'') like 'seed:%' as is_seed
      from triovist_ranking_private_v2.results x
      join triovist_ranking_private_v2.jobs j on j.id=x.job_id
      join triovist_ranking_private_v2.runs r on r.id=j.run_id
      cross join lateral jsonb_array_elements(x.hypotheses) h
      where r.status='completed' and x.hypotheses @> jsonb_build_array(jsonb_build_object('id',p_id))
        and h->>'id'=p_id
      order by is_seed,r.source_at desc,r.id desc limit 50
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

create or replace function triovist_listing_ai.ranking_handoff()
returns jsonb language sql stable security definer set search_path=''
as $$
  with latest as (
    select id,source_at from triovist_ranking_private_v2.reporting_run()
    where exists (select 1 from triovist_listing_ai.settings where enabled)
  )
  select jsonb_build_object(
    'run_id',l.id,'source_at',l.source_at,
    'hypotheses',coalesce((
      select jsonb_agg(h || jsonb_build_object(
        'group_id',j.group_id,'category',j.category,'subgroup',j.subgroup,'usage','association_only'
      ) order by j.group_id,h->>'factor')
      from triovist_ranking_private_v2.jobs j
      join triovist_ranking_private_v2.results x on x.job_id=j.id
      cross join lateral jsonb_array_elements(x.hypotheses) h
      where j.run_id=l.id and h->>'status'='probable'
    ),'[]'::jsonb)
  )
  from latest l;
$$;
