set local lock_timeout = '3s';

create function triovist_ranking_worker_private.strategy_extras(
  category_name text, subgroup_name text, cutoff timestamptz, published_portfolio jsonb
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  first_day timestamptz := (((cutoff at time zone 'Europe/Minsk')::date-34)::timestamp at time zone 'Europe/Minsk');
  closed_month date := date_trunc('month',cutoff at time zone 'Europe/Minsk')::date;
  group_key text := triovist_ranking_private_v2.group_id(category_name,subgroup_name);
  extras jsonb;
begin
  with group_skus as materialized (
    select distinct p->>'sku' as sku from jsonb_array_elements(published_portfolio) p
  ), latest_publication as materialized (
    -- Use the same published portfolio context as ranking_input to resolve card identities.
    select p.manager_email, i.id
    from private.triovist_content_current_pointer_v236404 p
    cross join lateral (
      select i.id
      from public.triovist_content_imports i
      join public.triovist_21vek_top_runs t on t.id=case
        when i.summary->>'top_run_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (i.summary->>'top_run_id')::uuid end
      join public.triovist_21vek_shadow_runs c on c.id=case
        when i.summary->>'shadow_run_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then (i.summary->>'shadow_run_id')::uuid end
      where i.manager_email=p.manager_email and i.status='complete' and i.completed_at between first_day and cutoff
        and i.summary->>'promotion_mode'='safe_stage_v236403' and t.status='complete' and c.status='complete'
        and t.finished_at between first_day and i.completed_at and c.finished_at<=t.started_at
        and t.notes->>'page_size'='60' and t.notes->>'deep_exact'='false'
      order by i.completed_at desc,i.id
      limit 1
    ) i
    where exists (select 1 from group_skus)
  ), group_cards as materialized (
    select distinct c.manager_email,c.card_key,g.sku
    from latest_publication p
    join public.triovist_content_cards c on c.import_id=p.id and c.manager_email=p.manager_email
    join group_skus g on g.sku=btrim(c.sku)
    where coalesce(nullif(btrim(c.category),''),'Без категории')=category_name
      and coalesce(nullif(btrim(c.subgroup),''),'Без подгруппы')=subgroup_name
  ), hourly as materialized (
    select g.sku,category_name as category,subgroup_name as subgroup,btrim(o.keyword) as query,
      o.observed_at,o.run_id,
      case when o.position between 1 and 120 then o.position end as rank,
      case when o.position between 1 and 120 then 'observed'
        when o.search_total>120 then 'outside_depth'
        when o.search_total between 0 and 120 then 'not_found'
        else 'unresolved'
      end as state,
      '21vek_hourly' as source,'own_hourly_v1' as parser_version,120 as depth,'unknown' as ad_status,
      r.finished_at as run_finished_at
    from group_cards g
    join public.triovist_own_hourly_observations_v1 o on o.manager_email=g.manager_email and o.card_key=g.card_key
      and o.observed_at between first_day and cutoff and btrim(o.sku)=g.sku
    join public.triovist_own_hourly_runs_v1 r on r.id=o.run_id and r.status in ('complete','partial')
      and r.finished_at between o.observed_at and cutoff
    where nullif(btrim(o.keyword),'') is not null and length(o.keyword)<=300
      and o.keyword !~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'
    limit 12001
  ), active_scopes as materialized (
    select s.scope_key
    from public.triovist_market_scopes_v1 s
    where s.enabled and s.scope_key ~ '^[a-z0-9][a-z0-9_-]{0,199}$'
      and exists (select 1 from public.triovist_market_rules_v1 r where r.profile_key=s.profile_key)
  ), linked_scopes as materialized (
    select s.scope_key
    from active_scopes s
    where exists (
      select 1
      from group_skus g
      join public.triovist_market_own_position_snapshots_v1 m on m.scope_key=s.scope_key and m.sku=g.sku
        and m.observed_date between (first_day at time zone 'Europe/Minsk')::date and (cutoff at time zone 'Europe/Minsk')::date
        and m.observed_at between first_day and cutoff
      join public.triovist_market_runs_v1 r on r.id=m.run_id and r.status in ('complete','partial')
        and r.finished_at between m.observed_at and cutoff
        and r.notes->>'position_contract'='page1=1..60,page2=61..120,21vek default desktop ranking'
      where exists (
        select 1
        from jsonb_array_elements(case when jsonb_typeof(r.notes->'scopes')='array'
          then r.notes->'scopes' else '[]'::jsonb end) n
        where n->>'scope'=m.scope_key and n->>'error' is null
          and n->>'competitors' ~ '^[1-9][0-9]{0,5}$'
      )
    )
  ), sales_months as materialized (
    select i.month,max(i.imported_at) as imported_at
    from public.triovist_sales_imports i
    where i.month>=closed_month-interval '12 months' and i.month<closed_month
    group by i.month
    having max(i.imported_at)<=cutoff
  ), sales as materialized (
    select g.sku,i.month as period,sum(o.qty) as units,'month' as grain,
      'triovist_internal_sell_in' as source,
      greatest(i.imported_at,max(o.imported_at)) as source_imported_at,
      false as row_availability_verified,
      case when count(o.revenue)=count(*) then sum(o.revenue) end as revenue_byn,
      count(*) as source_rows,count(o.revenue) as revenue_rows
    from sales_months i
    join public.triovist_sales_resolved_cache s on s.month=i.month
    join group_skus g on g.sku=btrim(s.sku)
    join public.triovist_sales_override o on o.id=s.source_id and o.month=s.month
    where regexp_replace(lower(btrim(o.client_name)),'[^[:alnum:]]','','g')='триовистооо'
    group by g.sku,i.month,i.imported_at
    having max(o.imported_at)<=cutoff
  )
  select case when (select count(*) from hourly)>12000 then null else jsonb_build_object(
    'hourly',coalesce((select jsonb_agg(to_jsonb(h)-'run_finished_at' order by h.observed_at,h.sku,h.query,h.run_id)
      from hourly h),'[]'::jsonb),
    'hourly_manifest',(select jsonb_build_object('latest_completed_at',max(h.run_finished_at),
      'latest_observed_at',max(h.observed_at),'window_start',first_day,'cutoff',cutoff) from hourly h),
    'market_scope_map',jsonb_build_object(group_key,
      coalesce((select jsonb_agg(scope_key order by scope_key) from linked_scopes),'[]'::jsonb)),
    'sales',coalesce((select jsonb_agg(to_jsonb(s) order by s.sku,s.period) from sales s),'[]'::jsonb),
    'sources',jsonb_build_object(
      'hourly',jsonb_build_object('source','triovist_own_hourly_observations_v1','depth',120,
        'window_days',35,'rows',(select count(*) from hourly),'rank_context','unknown_region_no_ad_markup'),
      'market_scope_map',jsonb_build_object('source','historical_market_own_sku_link',
        'policy','enabled_scope_with_technical_rules_and_published_discovery',
        'exact_effective_query_required',true),
      'sales',jsonb_build_object('source','triovist_internal_sell_in','grain','month','currency','BYN',
        'sources',jsonb_build_array('triovist_sales_resolved_cache','triovist_sales_override','triovist_sales_imports'),
        'window_months',12,'publication_verified',false,'retail_sell_through_available',false,
        'rows',(select count(*) from sales))
    )
  ) end
  into extras;
  if extras is null then
    raise exception 'strategy_hourly_input_budget_exceeded' using errcode='54000';
  end if;
  return extras;
end;
$$;

create function triovist_ranking_worker_private.strategy_input(
  p_category text,p_subgroup text,p_as_of timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  base jsonb;
  extras jsonb;
  result jsonb;
begin
  base := public.triovist_ranking_input_v2(p_category,p_subgroup,p_as_of);
  extras := triovist_ranking_worker_private.strategy_extras(btrim(p_category),btrim(p_subgroup),
    (base->>'as_of')::timestamptz,base->'portfolio');
  result := jsonb_set(base || extras,'{sources}',base->'sources' || extras->'sources');
  if octet_length(result::text)>20000000 then
    raise exception 'strategy_input_budget_exceeded' using errcode='54000';
  end if;
  return result;
end;
$$;

create function public.triovist_strategy_input_v1(
  p_category text,p_subgroup text,p_as_of timestamptz
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
set statement_timeout = '8s'
as $$
  select triovist_ranking_worker_private.strategy_input(p_category,p_subgroup,p_as_of);
$$;

revoke all on function triovist_ranking_worker_private.strategy_extras(text,text,timestamptz,jsonb)
  from public,anon,authenticated,service_role;
revoke all on function triovist_ranking_worker_private.strategy_input(text,text,timestamptz)
  from public,anon,authenticated,service_role;
revoke all on function public.triovist_strategy_input_v1(text,text,timestamptz)
  from public,anon,authenticated,service_role;
grant execute on function triovist_ranking_worker_private.strategy_input(text,text,timestamptz) to service_role;
grant execute on function public.triovist_strategy_input_v1(text,text,timestamptz) to service_role;
