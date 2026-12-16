set local lock_timeout = '3s';
set local statement_timeout = '60s';
create schema triovist_listing_ai;
revoke all on schema triovist_listing_ai from public, anon, authenticated, service_role;
grant usage on schema triovist_listing_ai to authenticated;

create role triovist_listing_researcher nologin;
create role triovist_listing_strategist nologin;
grant usage on schema triovist_listing_ai to triovist_listing_researcher, triovist_listing_strategist;
alter default privileges in schema triovist_listing_ai revoke execute on functions from public;

create table triovist_listing_ai.settings (
  singleton boolean primary key default true check (singleton),
  owner_id uuid not null references auth.users(id),
  enabled boolean not null default false
);
create table triovist_listing_ai.research (
  batch_id text primary key,
  source_at timestamptz not null,
  created_at timestamptz not null default now(),
  report jsonb not null
);
create table triovist_listing_ai.strategy (
  batch_id text primary key references triovist_listing_ai.research(batch_id),
  created_at timestamptz not null default now(),
  recommendations jsonb not null
);
create table triovist_listing_ai.decisions (
  decision_id bigint generated always as identity primary key,
  batch_id text not null references triovist_listing_ai.strategy(batch_id),
  recommendation_id text not null,
  request_id uuid not null unique,
  owner_id uuid not null references auth.users(id),
  status text not null check (status in ('approved','deferred')),
  created_at timestamptz not null default now()
);
create index triovist_listing_ai_decision_lookup
  on triovist_listing_ai.decisions (owner_id, batch_id, recommendation_id, decision_id desc);

create table triovist_listing_ai.changes (
  batch_id text not null references triovist_listing_ai.strategy(batch_id),
  recommendation_id text not null,
  request_id uuid not null unique,
  owner_id uuid not null references auth.users(id),
  changed_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (owner_id,batch_id,recommendation_id)
);

alter table triovist_listing_ai.settings enable row level security;
alter table triovist_listing_ai.research enable row level security;
alter table triovist_listing_ai.strategy enable row level security;
alter table triovist_listing_ai.decisions enable row level security;
alter table triovist_listing_ai.changes enable row level security;
revoke all on all tables in schema triovist_listing_ai from public, anon, authenticated, service_role;

create function triovist_listing_ai.owner_allowed()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from triovist_listing_ai.settings s where s.enabled and s.owner_id = auth.uid()
  );
$$;

create function triovist_listing_ai.source_rows()
returns table (
  row_key text, manager_email text, card_key text, sku text, product_name text,
  category text, subgroup text, product_url text, keyword text,
  top_run_id uuid, card_run_id uuid, observed_at timestamptz, card_at timestamptz,
  parser_version text, "position" integer, rank_state text, price numeric,
  in_stock boolean, description_present boolean, photo_count integer,
  rating numeric, review_count integer, market_at timestamptz
)
language sql stable set search_path = ''
as $$
  with market as materialized (
    select sku, max(observed_at) as observed_at
    from public.triovist_market_own_positions_current_v1 group by sku
  )
  select md5(jsonb_build_array(c.manager_email, c.card_key, t.keyword)::text),
    c.manager_email, c.card_key, btrim(c.sku), c.product_name,
    coalesce(nullif(btrim(c.category), ''), 'Без категории'),
    coalesce(nullif(btrim(c.subgroup), ''), 'Без подгруппы'), c.product_url,
    coalesce(nullif(btrim(t.keyword), ''), nullif(btrim(c.keyword), '')),
    tr.id, cr.id, t.observed_at, s.observed_at, tr.parser_version,
    case when t.position_exact and t.position > 0 and nullif(btrim(t.error_text),'') is null then t.position end,
    case when t.id is null then 'missing'
         when nullif(btrim(t.error_text),'') is not null then 'error'
         when t.position_exact and t.position > 0 then 'observed'
         else 'unresolved' end,
    case when s.error_text is null and s.current_price > 0 then s.current_price end,
    case when s.error_text is null then s.in_stock end,
    case when s.error_text is null then s.description_present end,
    case when s.error_text is null then s.photo_count end,
    case when s.error_text is null then s.product_rating end,
    case when s.error_text is null then s.review_count end, m.observed_at
  from private.triovist_content_current_pointer_v236404 p
  join public.triovist_content_cards c on c.import_id = p.import_id and c.manager_email = p.manager_email
  left join public.triovist_21vek_top_runs tr on tr.id = p.top_run_id and tr.status = 'complete'
  left join public.triovist_21vek_top_snapshots t
    on t.run_id = tr.id and t.manager_email = c.manager_email and t.card_key = c.card_key and btrim(t.sku) = btrim(c.sku)
  left join public.triovist_21vek_shadow_runs cr on cr.id = p.run_id and cr.status = 'complete'
  left join public.triovist_21vek_shadow_snapshots s
    on s.run_id = cr.id and s.manager_email = c.manager_email and s.card_key = c.card_key
  left join market m on m.sku = btrim(c.sku)
  where nullif(btrim(c.sku),'') is not null;
$$;

create function triovist_listing_ai.research_input()
returns jsonb language sql stable security definer set search_path = ''
as $$
  with current_rows as materialized (select * from triovist_listing_ai.source_rows()),
  older_runs as materialized (
    select id, parser_version from public.triovist_21vek_top_runs
    where status = 'complete' and finished_at >= now() - interval '35 days'
    order by finished_at desc, id desc limit 35
  ),
  prior as materialized (
    select distinct on (c.row_key) c.row_key, t.position, t.observed_at
    from older_runs r join public.triovist_21vek_top_snapshots t on t.run_id = r.id
    join current_rows c on c.manager_email = t.manager_email and c.card_key = t.card_key
      and c.sku = btrim(t.sku) and c.keyword = t.keyword and c.parser_version = r.parser_version
    where t.observed_at < c.observed_at and t.observed_at >= c.observed_at - interval '14 days'
      and (t.observed_at at time zone 'Europe/Minsk')::date < (c.observed_at at time zone 'Europe/Minsk')::date
      and t.error_text is null and t.position_exact and t.position > 0
    order by c.row_key,t.observed_at desc,t.id desc
  ),
  versioned as (
    select c.row_key,c.sku,c.product_name,c.category,c.subgroup,c.keyword,c.observed_at,c.position,c.rank_state,
      c.card_at,c.price,c.in_stock,c.description_present,c.photo_count,c.market_at,
      c.top_run_id,c.card_run_id,p.position as prior_position,p.observed_at as prior_at
    from current_rows c left join prior p using (row_key)
  )
  select jsonb_build_object(
    'source_at', greatest(max(observed_at),max(card_at),max(market_at)),
    'rows', coalesce(jsonb_agg(to_jsonb(v) order by row_key), '[]'::jsonb)
  )
  from versioned v
  where exists (select 1 from triovist_listing_ai.settings s where s.enabled);
$$;

create function triovist_listing_ai.publish_research(p_batch text,p_source_at timestamptz,p_report jsonb)
returns void language sql security definer set search_path = ''
as $$
  insert into triovist_listing_ai.research(batch_id,source_at,report)
  select p_batch,p_source_at,p_report
  where p_batch ~ '^[0-9a-f]{64}$' and jsonb_typeof(p_report) = 'object'
    and octet_length(p_report::text) < 1000000
    and exists (select 1 from triovist_listing_ai.settings s where s.enabled)
  on conflict (batch_id) do nothing;
$$;

create function triovist_listing_ai.strategy_input()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('batch_id',r.batch_id,'report',r.report)
  from triovist_listing_ai.research r
  where exists (select 1 from triovist_listing_ai.settings s where s.enabled)
  order by r.source_at desc,r.created_at desc,r.batch_id desc limit 1
$$;

create function triovist_listing_ai.publish_strategy(p_batch text,p_recommendations jsonb)
returns void language sql security definer set search_path = ''
as $$
  insert into triovist_listing_ai.strategy(batch_id,recommendations)
  select p_batch,p_recommendations
  where jsonb_typeof(p_recommendations) = 'array'
    and octet_length(p_recommendations::text) < 1000000
    and exists (select 1 from triovist_listing_ai.settings s where s.enabled)
  on conflict (batch_id) do nothing;
$$;

create function triovist_listing_ai.workspace(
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
      select distinct on (d.batch_id,d.recommendation_id) d.*
      from triovist_listing_ai.decisions d where d.owner_id = actor
      order by d.batch_id,d.recommendation_id,d.decision_id desc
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
    left join triovist_listing_ai.changes c
      on c.owner_id=d.owner_id and c.batch_id=d.batch_id and c.recommendation_id=d.recommendation_id
    where r.value->>'id'=d.recommendation_id;
  elsif p_view in ('hypotheses','recommendations') then
    with latest as (
      select r.batch_id,r.source_at,r.created_at,r.report,
        s.created_at as strategy_at,s.recommendations
      from triovist_listing_ai.research r left join triovist_listing_ai.strategy s using (batch_id)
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
            where a.owner_id=actor and a.batch_id=l.batch_id and a.recommendation_id=(rec.value->>'id')
            order by a.decision_id desc limit 1
          ) d on true
        ),'[]'::jsonb) end)
    into result from latest l;
  else
    raise exception 'listing_ai_invalid_view' using errcode = '22023';
  end if;
  return result;
end;
$$;

create function triovist_listing_ai.record_decision(
  p_batch text,p_id text,p_status text,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  saved triovist_listing_ai.decisions;
begin
  if not triovist_listing_ai.owner_allowed() then
    raise exception 'listing_ai_owner_only' using errcode = '42501';
  end if;
  if p_request_id is null or p_status is null or p_status not in ('approved','deferred') or p_id is null
    or not exists (
      select 1 from triovist_listing_ai.strategy s
      cross join lateral jsonb_array_elements(s.recommendations) r
      where s.batch_id = p_batch and r->>'id' = p_id
    ) then
    raise exception 'listing_ai_invalid_decision' using errcode = '22023';
  end if;
  insert into triovist_listing_ai.decisions(batch_id,recommendation_id,request_id,owner_id,status)
  values (p_batch,p_id,p_request_id,actor,p_status) on conflict (request_id) do nothing;

  select * into saved from triovist_listing_ai.decisions where request_id = p_request_id;
  if saved.owner_id is distinct from actor or saved.batch_id is distinct from p_batch
    or saved.recommendation_id is distinct from p_id or saved.status is distinct from p_status then
    raise exception 'listing_ai_request_conflict' using errcode = '23505';
  end if;
  return jsonb_build_object('status',saved.status,'created_at',saved.created_at);
end;
$$;

create function triovist_listing_ai.record_change(
  p_batch text,p_id text,p_changed_at timestamptz,p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  approved triovist_listing_ai.decisions;
  saved triovist_listing_ai.changes;
begin
  if not triovist_listing_ai.owner_allowed() then
    raise exception 'listing_ai_owner_only' using errcode = '42501';
  end if;
  select * into saved from triovist_listing_ai.changes where request_id=p_request_id;
  if not found then
    select * into approved from triovist_listing_ai.decisions d
    where d.owner_id=actor and d.batch_id=p_batch and d.recommendation_id=p_id
    order by d.decision_id desc limit 1;

    if approved.status is distinct from 'approved' or p_request_id is null or p_changed_at is null
      or p_changed_at < date_trunc('minute',approved.created_at) or p_changed_at > now() then
      raise exception 'listing_ai_invalid_change' using errcode = '22023';
    end if;
    insert into triovist_listing_ai.changes(batch_id,recommendation_id,request_id,owner_id,changed_at)
    values (p_batch,p_id,p_request_id,actor,p_changed_at) on conflict do nothing;
    select * into saved from triovist_listing_ai.changes where request_id=p_request_id;
  end if;
  if saved.owner_id is distinct from actor or saved.batch_id is distinct from p_batch
    or saved.recommendation_id is distinct from p_id or saved.changed_at is distinct from p_changed_at then
    raise exception 'listing_ai_change_conflict' using errcode = '23505';
  end if;
  return jsonb_build_object('changed_at',saved.changed_at);
end;
$$;

create function public.triovist_listing_ai_change_v1(
  p_batch text,p_id text,p_changed_at timestamptz,p_request_id uuid
)
returns jsonb language sql security invoker set search_path = ''
as $$ select triovist_listing_ai.record_change(p_batch,p_id,p_changed_at,p_request_id) $$;

create function public.triovist_listing_ai_access_v1()
returns boolean language sql stable security invoker set search_path = ''
as $$ select triovist_listing_ai.owner_allowed() $$;

create function public.triovist_listing_ai_read_v1(
  p_view text,p_category text default null,p_search text default null,p_offset integer default 0,p_key text default null
)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select triovist_listing_ai.workspace(p_view,p_category,p_search,p_offset,p_key) $$;

create function public.triovist_listing_ai_decision_v1(
  p_batch text,p_id text,p_status text,p_request_id uuid
)
returns jsonb language sql security invoker set search_path = ''
as $$ select triovist_listing_ai.record_decision(p_batch,p_id,p_status,p_request_id) $$;

revoke all on all functions in schema triovist_listing_ai from public, anon, authenticated, service_role;
grant execute on function triovist_listing_ai.owner_allowed(),
  triovist_listing_ai.workspace(text,text,text,integer,text),
  triovist_listing_ai.record_decision(text,text,text,uuid),
  triovist_listing_ai.record_change(text,text,timestamptz,uuid) to authenticated;
grant execute on function triovist_listing_ai.research_input(),
  triovist_listing_ai.publish_research(text,timestamptz,jsonb) to triovist_listing_researcher;
grant execute on function triovist_listing_ai.strategy_input(),
  triovist_listing_ai.publish_strategy(text,jsonb) to triovist_listing_strategist;

revoke all on function public.triovist_listing_ai_access_v1(),
  public.triovist_listing_ai_read_v1(text,text,text,integer,text),
  public.triovist_listing_ai_decision_v1(text,text,text,uuid),
  public.triovist_listing_ai_change_v1(text,text,timestamptz,uuid) from public,anon,authenticated,service_role;
grant execute on function public.triovist_listing_ai_access_v1(),
  public.triovist_listing_ai_read_v1(text,text,text,integer,text),
  public.triovist_listing_ai_decision_v1(text,text,text,uuid),
  public.triovist_listing_ai_change_v1(text,text,timestamptz,uuid) to authenticated;
