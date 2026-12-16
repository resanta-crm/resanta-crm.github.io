set local lock_timeout = '3s';

create schema if not exists triovist_ranking_worker_private;
revoke all on schema triovist_ranking_worker_private from public, anon, authenticated;
grant usage on schema triovist_ranking_worker_private to service_role;

create function triovist_ranking_worker_private.ranking_input(
  p_category text, p_subgroup text, p_as_of timestamptz
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set lock_timeout = '1s'
as $$
declare
  cutoff timestamptz := least(p_as_of,statement_timestamp());
  first_day timestamptz;
  category_name text := nullif(btrim(p_category),'');
  subgroup_name text := nullif(btrim(p_subgroup),'');
  closed_month date;
  result jsonb;
begin
  if category_name is null or subgroup_name is null
    or length(category_name)>200 or length(subgroup_name)>200
    or p_as_of is null or not isfinite(p_as_of)
    or p_as_of>statement_timestamp()+interval '1 minute'
  then
    raise exception 'invalid_ranking_worker_input' using errcode='22023';
  end if;
  -- Thirty-five Minsk calendar days, including the possibly incomplete end date.
  first_day := (((cutoff at time zone 'Europe/Minsk')::date-34)::timestamp at time zone 'Europe/Minsk');
  closed_month := date_trunc('month',cutoff at time zone 'Europe/Minsk')::date;

  with roster as materialized (
    select p.manager_email
    from private.triovist_content_current_pointer_v236404 p
  ), published_imports as materialized (
    select i.id,i.manager_email,i.completed_at,
      (i.summary->>'top_run_id')::uuid as top_run_id,
      (i.summary->>'shadow_run_id')::uuid as card_run_id
    from public.triovist_content_imports i
    join roster z using (manager_email)
    where i.status='complete' and i.completed_at between first_day and cutoff
      and i.summary->>'promotion_mode'='safe_stage_v236403'
      and i.summary->>'top_run_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      and i.summary->>'shadow_run_id' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ), published_pairs as materialized (
    select distinct on (i.manager_email,i.top_run_id)
      i.id,i.manager_email,i.top_run_id,i.card_run_id,i.completed_at,t.parser_version
    from published_imports i
    join public.triovist_21vek_top_runs t on t.id=i.top_run_id
    join public.triovist_21vek_shadow_runs c on c.id=i.card_run_id
    where t.status='complete' and c.status='complete'
      and t.finished_at between first_day and least(i.completed_at,cutoff)
      and c.finished_at<=t.started_at
      and t.notes->>'page_size'='60' and t.notes->>'deep_exact'='false'
    order by i.manager_email,i.top_run_id,i.completed_at desc,i.id
  ), portfolio_asof as materialized (
    select distinct on (i.manager_email) i.manager_email,i.id
    from published_pairs i
    order by i.manager_email,i.completed_at desc,i.id
  ), group_cards as materialized (
    select distinct p.manager_email,c.card_key,btrim(c.sku) as sku,c.product_name as name
    from portfolio_asof p
    join public.triovist_content_cards c on c.import_id=p.id and c.manager_email=p.manager_email
    where coalesce(nullif(btrim(c.category),''),'Без категории')=category_name
      and coalesce(nullif(btrim(c.subgroup),''),'Без подгруппы')=subgroup_name
      and nullif(btrim(c.sku),'') is not null
      and length(btrim(c.sku))<=64 and length(coalesce(c.product_name,''))<=300
      and concat_ws(' ',c.sku,c.product_name) !~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'
    order by 1,2,3,4
    limit 251
  ), group_skus as materialized (
    select distinct sku from group_cards
  ), observations as materialized (
    select g.sku,category_name as category,subgroup_name as subgroup,t.observed_at,
      btrim(t.keyword) as query,
      case when nullif(btrim(t.error_text),'') is null and t.position_exact
        and t.position between 1 and 60 then t.position end as rank,
      case when nullif(btrim(t.error_text),'') is not null then 'error'
        when t.position_exact and t.position between 1 and 60 then 'observed'
        when t.top60 is false and t.search_total>60 then 'outside_depth'
        when t.top60 is false and t.search_total between 0 and 60 then 'not_found'
        else 'unresolved'
      end as state,t.run_id,p.parser_version,60 as depth,t.search_total,
      case when s.error_text is null and s.current_price>0 then s.current_price end as price,
      case when s.error_text is null and s.base_price>0 then s.base_price end as base_price,
      case when s.error_text is null and status.raw='in' then true
        when s.error_text is null and status.raw='out' then false end as available,
      case when nullif(btrim(s.error_text),'') is not null then 'error'
        when status.raw in ('in','out','request','archive') then status.raw
        when status.raw='public_listing_unavailable' then 'removed'
        else 'unknown'
      end as availability_state,
      case when s.error_text is null and status.raw in ('in','out','request','archive')
        and s.delivery_minsk_days>0 then s.delivery_minsk_days end as delivery_days,
      case when s.error_text is null and status.raw in ('in','out','request','archive')
        and s.delivery_minsk_days>0 then 'minsk' end as delivery_region,
      case when s.error_text is null and status.raw in ('in','out','request','archive') then s.product_rating end as rating,
      case when s.error_text is null and status.raw in ('in','out','request','archive') then s.review_count end as reviews,
      case when s.error_text is null and status.raw in ('in','out','request','archive') then s.photo_count end as photos,
      case when s.error_text is null and status.raw in ('in','out','request','archive') then s.description_present end as description,
      s.observed_at as card_at,s.run_id as card_run_id,
      'search' as surface,'default' as sort,'desktop' as device,'[]' as filters,
      null::text as region,'unknown' as ad_status,'promoted_21vek_top' as source
    from group_cards g
    join published_pairs p using(manager_email)
    -- The complete triple is a unique indexed key. Keep it parameterized per card.
    join lateral (
      select snap.run_id,snap.keyword,snap.position,snap.position_exact,snap.top60,
        snap.search_total,snap.observed_at,snap.error_text
      from public.triovist_21vek_top_snapshots snap
      where snap.run_id=p.top_run_id and snap.manager_email=p.manager_email and snap.card_key=g.card_key
        and btrim(snap.sku)=g.sku
      limit 1
    ) t on true
    left join public.triovist_21vek_shadow_snapshots s
      on s.run_id=p.card_run_id and s.manager_email=p.manager_email and s.card_key=g.card_key
      and btrim(s.sku)=g.sku and s.observed_at<=t.observed_at
    cross join lateral (select lower(btrim(s.parser_payload->>'status_raw')) as raw) status
    where t.observed_at between first_day and cutoff
      and nullif(btrim(t.keyword),'') is not null and length(t.keyword)<=300
      and t.keyword !~* '[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}'
    limit 15001
  ), own_queries as materialized (
    select distinct query from observations
  ), market_runs as materialized (
    select r.id,r.status,r.parser_version,r.notes
    from public.triovist_market_runs_v1 r
    where (select count(*) from group_cards)<=250
      and (select count(*) from observations)<=15000
      and r.status in ('complete','partial') and r.finished_at between first_day and cutoff
      and r.notes->>'position_contract'='page1=1..60,page2=61..120,21vek default desktop ranking'
  ), effective_scopes as materialized (
    select distinct r.id,r.status,r.parser_version,n.scope->>'scope' as scope_key,q.query
    from market_runs r
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(r.notes->'scopes')='array' then r.notes->'scopes' else '[]'::jsonb end
    ) n(scope)
    cross join lateral jsonb_array_elements_text(case
      when jsonb_typeof(n.scope->'effective_queries')='array' then n.scope->'effective_queries'
      else jsonb_build_array(n.scope->>'effective_query')
    end) q(query)
    join own_queries o on o.query=q.query
    where n.scope->>'error' is null and nullif(n.scope->>'scope','') is not null
      and length(n.scope->>'scope')<=200 and n.scope->>'scope' !~* '@'
  ), market_observations as materialized (
    select m.search_query as query,m.observed_at,m.run_id,
      md5('market-product:'||coalesce(nullif(m.external_id,''),m.product_key)) as item_id,
      m.position as rank,case when m.current_price>0 then m.current_price end as price,
      m.in_stock as available,m.scope_key,e.parser_version,120 as depth,60 as exported_rank_max,
      e.status as run_status,m.error_text is not null as card_error,m.product_rating as rating,m.review_count as reviews,
      'observed' as state,'search' as surface,'default' as sort,'desktop' as device,'[]' as filters,
      null::text as region,'unknown' as ad_status,'21vek_market_discovery' as source,
      true as price_may_be_carried_forward,true as availability_may_be_carried_forward,
      'possibly_carried_forward' as price_provenance,'possibly_carried_forward' as availability_provenance
    from effective_scopes e
    join public.triovist_market_product_snapshots_v1 m
      on m.run_id=e.id and m.scope_key=e.scope_key and m.search_query=e.query
    where m.position between 1 and 60 and m.page_no=1 and m.observed_at between first_day and cutoff
    limit 28001
  ), sales_months as materialized (
    select i.month,max(i.imported_at) as imported_at
    from public.triovist_sales_imports i
    where i.month>=closed_month-interval '2 months' and i.month<closed_month
    group by i.month
    having max(i.imported_at)<=cutoff
  ), sales_rows as (
    select g.sku,s.month as period,sum(s.qty) as units,'month' as grain,
      'triovist_internal_sell_in' as source,true as closed,false as row_availability_verified,
      i.imported_at as source_imported_at
    from sales_months i
    join public.triovist_sales_resolved_cache s on s.month=i.month
    join group_skus g on btrim(s.sku)=g.sku
    group by g.sku,s.month,i.imported_at
  ), stock_input as (
    select g.sku,b.report_date as snapshot_date,b.updated_at as observed_at,b.qty_avail as quantity,
      b.unit,'crm_stock_balances_available' as source,
      'crm_balance:'||md5(coalesce(b.warehouse,'')) as warehouse
    from group_skus g
    join public.stock_balances b on btrim(b.sku)=g.sku
    where b.updated_at between first_day and cutoff and b.updated_at >= (b.report_date::timestamp at time zone 'Europe/Minsk')
    union all
    select g.sku,b.snapshot_date,b.imported_at,b.qty_stock,'шт','chekhov_stock_warehouse','chekhov_stock_warehouse'
    from group_skus g
    join public.triovist_chekhov_stock b on btrim(b.sku)=g.sku
    where b.imported_at between first_day and cutoff and b.imported_at >= (b.snapshot_date::timestamp at time zone 'Europe/Minsk')
    union all
    select g.sku,b.snapshot_date,b.imported_at,b.qty_free,'шт','partner_stock_free','partner_stock_free'
    from group_skus g
    join public.triovist_partner_stock b on btrim(b.sku)=g.sku
    where not coalesce(b.excluded,false)
      and b.imported_at between first_day and cutoff and b.imported_at >= (b.snapshot_date::timestamp at time zone 'Europe/Minsk')
  ), stocks as (
    select ski.sku,ski.snapshot_date,max(ski.observed_at) as observed_at,sum(ski.quantity) as quantity,
      ski.unit,ski.source,ski.warehouse,'snapshot_date' as grain
    from stock_input ski
    where ski.quantity is not null
    group by ski.sku,ski.snapshot_date,ski.unit,ski.source,ski.warehouse
  )
  select case when (select count(*) from group_cards)>250
      or (select count(*) from observations)>15000
      or (select count(*) from market_observations)>28000 then null
    else jsonb_build_object(
      'extracted_at',statement_timestamp(),
      'as_of',cutoff,
      'portfolio',coalesce((
        select jsonb_agg(jsonb_build_object('sku',g.sku,'category',category_name,'subgroup',subgroup_name,'name',g.name)
          order by g.sku)
        from (select distinct on (sku) sku,name from group_cards order by sku,name) g
      ),'[]'::jsonb),
      'own',coalesce((
        select jsonb_agg(to_jsonb(o) order by o.observed_at,o.sku,o.query,o.run_id,o.rank,o.card_run_id)
        from observations o
      ),'[]'::jsonb),
      'competitors',coalesce((
        select jsonb_agg(to_jsonb(m) order by m.observed_at,m.scope_key,m.query,m.rank,m.item_id)
        from market_observations m
      ),'[]'::jsonb),
      'sales',coalesce((
        select jsonb_agg(to_jsonb(s) order by s.sku,s.period) from sales_rows s
      ),'[]'::jsonb),
      'stocks',coalesce((
        select jsonb_agg(to_jsonb(s) order by s.sku,s.observed_at,s.warehouse,s.snapshot_date,s.unit) from stocks s
      ),'[]'::jsonb),
      'sources',jsonb_build_object(
        'scope_note','Одна подгруппа. 35 календарных дней по Минску. География ранжирования и рекламный статус неизвестны.',
        'portfolio',jsonb_build_object('sql_sources',jsonb_build_array('triovist_content_imports','triovist_content_cards'),
          'publication_cutoff',cutoff,'unique_skus',(select count(*) from group_skus)),
        'own',jsonb_build_object('source','promoted_21vek_top','window_days',35,'depth',60,
          'rows',(select count(*) from observations),'from',first_day,'through',cutoff),
        'competitors',jsonb_build_object('source','effective_query_market_discovery','scan_depth',120,'exported_rank_max',60,
          'rows',(select count(*) from market_observations),
          'price_and_availability','possibly_carried_forward'),
        'sales',jsonb_build_object('source','triovist_internal_sell_in','grain','month','publication_verified',false),
        'stocks',jsonb_build_object('grain','snapshot_date','time_basis','confirmed_source_import_or_update_time',
          'warehouse_scope','separate')
      )
    ) end
  into result;

  if result is null or octet_length(result::text)>16000000 then
    raise exception 'ranking_worker_input_budget_exceeded' using errcode='54000';
  end if;
  return result;
end;
$$;

create function public.triovist_ranking_input_v2(
  p_category text,p_subgroup text,p_as_of timestamptz
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
set statement_timeout = '6s'
as $$
  select triovist_ranking_worker_private.ranking_input(p_category,p_subgroup,p_as_of);
$$;

revoke all on function triovist_ranking_worker_private.ranking_input(text,text,timestamptz)
  from public, anon, authenticated, service_role;
revoke all on function public.triovist_ranking_input_v2(text,text,timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function triovist_ranking_worker_private.ranking_input(text,text,timestamptz) to service_role;
grant execute on function public.triovist_ranking_input_v2(text,text,timestamptz) to service_role;
