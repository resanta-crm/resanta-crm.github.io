set local lock_timeout='3s';
set local statement_timeout='60s';

create or replace function triovist_listing_ai.research_input()
returns jsonb language sql stable security definer set search_path = ''
as $$
  with current_rows as materialized (select * from triovist_listing_ai.source_rows()),
  older_runs as materialized (
    select id, parser_version from public.triovist_21vek_top_runs
    where status = 'complete' and finished_at >= now() - interval '35 days'
      and exists (select 1 from public.triovist_content_imports i where i.status='complete'
        and i.summary->>'top_run_id'=public.triovist_21vek_top_runs.id::text
        and i.summary->>'promotion_mode'='safe_stage_v236403')
    order by finished_at desc, id desc limit 35
  ),
  prior as materialized (
    select distinct on (c.row_key) c.row_key,
      case when nullif(btrim(t.error_text),'') is null and t.position_exact and t.position>0 then t.position end as position,
      t.observed_at
    from older_runs r join public.triovist_21vek_top_snapshots t on t.run_id = r.id
    join current_rows c on c.manager_email = t.manager_email and c.card_key = t.card_key
      and c.sku = btrim(t.sku) and c.keyword = t.keyword and c.parser_version = r.parser_version
    where t.observed_at < c.observed_at and t.observed_at >= c.observed_at - interval '14 days'
      and (t.observed_at at time zone 'Europe/Minsk')::date < (c.observed_at at time zone 'Europe/Minsk')::date
    order by c.row_key,t.observed_at desc,t.id desc
  ),
  versioned as (
    select c.row_key,c.sku,c.product_name,c.category,c.subgroup,c.keyword,c.observed_at,c.position,c.rank_state,
      c.card_at,c.price,
      case when sh.error_text is null and sh.parser_payload->>'status_raw'='in' then true
           when sh.error_text is null and sh.parser_payload->>'status_raw'='out' then false end as in_stock,
      c.description_present,c.photo_count,c.market_at,
      c.top_run_id,c.card_run_id,p.position as prior_position,p.observed_at as prior_at
    from current_rows c left join prior p using (row_key)
    left join public.triovist_21vek_shadow_snapshots sh on sh.run_id=c.card_run_id
      and sh.manager_email=c.manager_email and sh.card_key=c.card_key and btrim(sh.sku)=c.sku
  )
  select jsonb_build_object(
    'source_at', greatest(max(observed_at),max(card_at),max(market_at)),
    'rows', coalesce(jsonb_agg(to_jsonb(v) order by row_key), '[]'::jsonb)
  )
  from versioned v
  where exists (select 1 from triovist_listing_ai.settings s where s.enabled);
$$;

create or replace function triovist_listing_ai.workspace(
  p_view text,p_category text,p_search text,p_offset integer,p_key text
)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
  start_at integer := greatest(0, least(coalesce(p_offset,0),10000));
  actor uuid := auth.uid();
begin
  if not triovist_listing_ai.owner_allowed() then
    raise exception 'listing_ai_owner_only' using errcode = '42501';
  end if;
  if p_view = 'positions' then
    with src as materialized (select * from triovist_listing_ai.source_rows()),
    matched as materialized (
      select row_key,sku,product_name,category,subgroup,product_url,keyword,observed_at,card_at,
        position,rank_state,price,in_stock,market_at
      from src s
      where (nullif(p_category,'') is null or s.category = p_category)
        and (nullif(p_search,'') is null or
          strpos(lower(concat_ws(' ',s.sku,s.product_name,s.subgroup,s.keyword)),lower(left(p_search,120))) > 0)
    ),
    visible as (
      select * from matched order by category,subgroup,sku,row_key limit 50 offset start_at
    )
    select jsonb_build_object(
      'categories', (select jsonb_agg(c.category order by c.category) from (select distinct category from src) c),
      'total', (select count(*) from matched),
      'rows', coalesce((select jsonb_agg(to_jsonb(v) order by category,subgroup,sku,row_key) from visible v),'[]'::jsonb)
    ) into result;
  elsif p_view = 'history' then
    with picked as materialized (
      select * from triovist_listing_ai.source_rows() where row_key = p_key limit 1
    ),
    runs as materialized (
      select r.id,r.parser_version from public.triovist_21vek_top_runs r
      where r.status = 'complete' and r.finished_at >= now() - interval '35 days'
      order by r.finished_at desc,r.id desc limit 35
    ),
    history as (
      select t.observed_at,
        case when t.error_text is null and t.position_exact and t.position > 0 then t.position end as position,
        case when t.error_text is not null then 'error'
             when t.position_exact and t.position > 0 then 'observed' else 'unresolved' end as rank_state
      from picked p join runs r on r.parser_version = p.parser_version
      join public.triovist_21vek_top_snapshots t on t.run_id = r.id
        and t.manager_email = p.manager_email and t.card_key = p.card_key
        and btrim(t.sku) = p.sku and t.keyword = p.keyword and t.observed_at <= p.observed_at
    )
    select coalesce(jsonb_agg(to_jsonb(h) order by h.observed_at),'[]'::jsonb) into result from history h;
  elsif p_view = 'comparison' then
    with pinned as materialized (
      select t.manager_email,t.card_key,btrim(t.sku) as sku,t.keyword,tr.parser_version,t.observed_at
      from triovist_listing_ai.decisions d
      join triovist_listing_ai.strategy s using(batch_id)
      cross join lateral jsonb_array_elements(s.recommendations) rec
      join public.triovist_21vek_top_runs tr on tr.id::text=rec->>'top_run_id' and tr.status='complete'
      join public.triovist_21vek_top_snapshots t on t.run_id=tr.id
        and btrim(t.sku)=rec->>'sku' and md5(jsonb_build_array(t.manager_email,t.card_key,t.keyword)::text)=p_key
      where d.owner_id=actor and d.batch_id=p_category and d.recommendation_id=p_search
        and rec->>'id'=d.recommendation_id and rec->>'row_key'=p_key
      order by d.decision_id desc limit 1
    ),
    published as materialized (
      select distinct tr.id,tr.parser_version,tr.finished_at
      from pinned p
      join public.triovist_21vek_top_runs tr on tr.parser_version=p.parser_version and tr.status='complete'
        and tr.finished_at >= p.observed_at - interval '14 days'
      join public.triovist_content_imports i on i.status='complete' and i.summary->>'top_run_id'=tr.id::text
        and i.summary->>'promotion_mode'='safe_stage_v236403'
      order by tr.finished_at desc,tr.id desc limit 60
    ),
    history as (
      select t.observed_at,
        case when nullif(btrim(t.error_text),'') is null and t.position_exact and t.position>0 then t.position end as position,
        case when nullif(btrim(t.error_text),'') is not null then 'error'
             when t.position_exact and t.position>0 then 'observed' else 'unresolved' end as rank_state
      from pinned p join published r on r.parser_version=p.parser_version
      join public.triovist_21vek_top_snapshots t on t.run_id=r.id and t.manager_email=p.manager_email
        and t.card_key=p.card_key and btrim(t.sku)=p.sku and t.keyword=p.keyword
      where t.observed_at<=now()
    )
    select coalesce(jsonb_agg(to_jsonb(h) order by h.observed_at),'[]'::jsonb) into result from history h;
  elsif p_view = 'quality' then
    with rows as (
      select category,subgroup,count(distinct sku) as sku_count,
        count(distinct sku) filter (where position is not null) as ranked_count,
        count(distinct sku) filter (where market_at is not null) as market_count,
        max(observed_at) as newest_rank_at, max(market_at) as newest_market_at
      from triovist_listing_ai.source_rows() group by category,subgroup
    )
    select coalesce(jsonb_agg(to_jsonb(q) order by category,subgroup),'[]'::jsonb) into result from rows q;
  elsif p_view = 'tracking' then
    with decisions as (
      select distinct on (d.recommendation_id) d.*
      from triovist_listing_ai.decisions d where d.owner_id = actor
      order by d.recommendation_id,d.decision_id desc
    ),
    latest as (
      select * from decisions order by decision_id desc limit 60
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'batch_id',d.batch_id,'id',d.recommendation_id,'decision',d.status,'decision_at',d.created_at,
      'sku',r.value->>'sku','product_name',r.value->>'product_name','title',r.value->>'title',
      'row_key',r.value->>'row_key','keyword',r.value->>'keyword','changed_at',c.changed_at
    ) order by d.decision_id desc),'[]'::jsonb) into result
    from latest d join triovist_listing_ai.strategy s using (batch_id)
    cross join lateral jsonb_array_elements(s.recommendations) r
    left join lateral (
      select a.changed_at from triovist_listing_ai.changes a
      where a.owner_id=d.owner_id and a.recommendation_id=d.recommendation_id
      order by a.created_at desc limit 1
    ) c on true
    where r.value->>'id'=d.recommendation_id;
  elsif p_view in ('hypotheses','recommendations') then
    with latest as (
      select r.batch_id,r.source_at,r.created_at,r.report,
        s.created_at as strategy_at,s.recommendations
      from triovist_listing_ai.research r left join triovist_listing_ai.strategy s using (batch_id)
      where p_view='hypotheses' or s.batch_id is not null
      order by r.source_at desc,r.created_at desc,r.batch_id desc limit 1
    )
    select jsonb_build_object('batch_id',l.batch_id,'source_at',l.source_at,'research_at',l.created_at,
      'strategy_at',l.strategy_at,
      'rows', case when p_view = 'hypotheses' then l.report->'hypotheses'
        else coalesce((
          select jsonb_agg(rec.value || jsonb_build_object('decision',d.status,'decision_at',d.created_at) order by rec.ordinality)
          from jsonb_array_elements(l.recommendations) with ordinality rec
          left join lateral (
            select a.status,a.created_at from triovist_listing_ai.decisions a
            where a.owner_id=actor and a.recommendation_id=(rec.value->>'id')
            order by a.decision_id desc limit 1
          ) d on true
          where rec.value->>'signal' is distinct from 'availability' or exists (
            select 1 from public.triovist_21vek_top_snapshots t
            join public.triovist_21vek_shadow_snapshots sh on sh.manager_email=t.manager_email and sh.card_key=t.card_key
              and btrim(sh.sku)=btrim(t.sku)
            where t.run_id::text=rec.value->>'top_run_id' and sh.run_id::text=rec.value->>'card_run_id'
              and btrim(t.sku)=rec.value->>'sku' and md5(jsonb_build_array(t.manager_email,t.card_key,t.keyword)::text)=rec.value->>'row_key'
              and sh.error_text is null and sh.parser_payload->>'status_raw'='out'
          )
        ),'[]'::jsonb) end)
    into result from latest l;
  else
    raise exception 'listing_ai_invalid_view' using errcode = '22023';
  end if;
  return result;
end;
$$;
