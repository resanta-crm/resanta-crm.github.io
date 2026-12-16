set local lock_timeout='3s';

create function triovist_listing_ai.ranking_handoff()
returns jsonb language sql stable security definer set search_path=''
as $$
  with latest as (
    select id,source_at from triovist_ranking_private_v2.runs
    where status='completed' and exists (select 1 from triovist_listing_ai.settings where enabled)
    order by source_at desc,id desc limit 1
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

revoke all on function triovist_listing_ai.ranking_handoff() from public,anon,authenticated,service_role;
grant execute on function triovist_listing_ai.ranking_handoff() to triovist_listing_strategist;
