-- Include the reason for an alternative in the scope card without loading full technical details.
CREATE OR REPLACE FUNCTION public.triovist_market_dashboard_scope_v236357(p_scope_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  a record;
  v_scope text := btrim(coalesce(p_scope_key,''));
  v_payload jsonb;
  v_refreshed timestamptz;
  v_ranked_snapshot jsonb;
begin
  select * into a from public.triovist_content_actor();
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Нет доступа к конкурентам 21vek' using errcode='42501';
  end if;
  if v_scope='' then
    raise exception 'Не выбрана подгруппа' using errcode='22023';
  end if;
  if not exists(select 1 from public.triovist_market_scopes_v1 where scope_key=v_scope and enabled) then
    raise exception 'Подгруппа не найдена или отключена' using errcode='22023';
  end if;

  select payload,refreshed_at into v_payload,v_refreshed
  from public.triovist_market_dashboard_scope_cache_v236357
  where scope_key=v_scope;

  -- Attach the current Belarus MRC to the selected scope at read time.
  -- A new reference price must not wait for the next competitor analysis run.
  if v_payload is not null then
    v_payload := jsonb_set(v_payload, '{rows}', (
      select coalesce(jsonb_agg(x.row_data || jsonb_build_object(
        'mrc_byn', nullif(m.mrc_byn, 0),
        'mrc_delta_byn', case when m.mrc_byn > 0 and p.our_price > 0
          then round(p.our_price - m.mrc_byn, 2) end,
        'mrc_delta_pct', case when m.mrc_byn > 0 and p.our_price > 0
          then round((p.our_price - m.mrc_byn) * 100 / m.mrc_byn, 2) end,
        'mrc_source_file', m.source_file,
        'mrc_effective_date', m.effective_date
      ) || case when alternative.recommendation is not null
          then jsonb_build_object('recommendation', alternative.recommendation)
          else '{}'::jsonb end order by x.ord), '[]'::jsonb)
      from jsonb_array_elements(coalesce(v_payload->'rows','[]'::jsonb))
        with ordinality as x(row_data, ord)
      left join public.triovist_mrc_current m on m.sku = btrim(x.row_data->>'our_sku')
      left join public.triovist_market_analysis_current_v1 alternative
        on alternative.scope_key=v_scope and alternative.product_key=x.row_data->>'product_key'
       and alternative.our_sku=x.row_data->>'our_sku' and alternative.is_primary
       and alternative.status='conditional_alternative'
      cross join lateral (select nullif(x.row_data->>'our_price', '')::numeric our_price) p
    ));
  end if;

  -- A detail-page error does not invalidate a position obtained from the search result.
  with observed as materialized (
    select p.run_id,p.observed_at,p.search_query
    from public.triovist_market_products_current_v1 p
    join public.triovist_market_runs_v1 r on r.id=p.run_id and r.status in ('complete','partial')
    where p.scope_key=v_scope and p.position between 1 and 120
    union
    select p.run_id,p.observed_at,null::text
    from public.triovist_market_own_positions_current_v1 p
    join public.triovist_market_runs_v1 r on r.id=p.run_id and r.status in ('complete','partial')
    where p.scope_key=v_scope and p.in_top120 and p.position between 1 and 120
  ), capture as (
    select o.*
    from observed o
    join public.triovist_market_scopes_v1 s on s.scope_key=v_scope
    order by o.observed_at desc,o.run_id,(o.search_query=s.search_query) desc nulls last,o.search_query
    limit 1
  ), hits as (
    select p.position,p.product_key,null::text sku,p.brand,p.model product_name,p.product_url,p.current_price
    from capture c
    join public.triovist_market_products_current_v1 p
      on p.scope_key=v_scope and p.run_id=c.run_id and p.observed_at=c.observed_at and p.search_query=c.search_query
    where p.position between 1 and 120
    union all
    select p.position,null::text,p.sku,p.brand,p.product_name,p.product_url,p.current_price
    from capture c
    join public.triovist_market_own_position_snapshots_v1 p
      on p.scope_key=v_scope and p.run_id=c.run_id and p.observed_at=c.observed_at
      and p.observed_date=(c.observed_at at time zone 'Europe/Minsk')::date
    where p.in_top120 and p.position between 1 and 120
      and not exists (
        select 1 from observed o
        where o.run_id=c.run_id and o.observed_at=c.observed_at and o.search_query<>c.search_query
      )
  ), places as (
    select position, case when count(*)=1 then jsonb_agg(to_jsonb(h))->0
      else jsonb_build_object('position',position) end item
    from hits h
    group by position
  )
  select jsonb_build_object(
    'observed_at',c.observed_at,'search_query',c.search_query,
    'rows',coalesce((select jsonb_agg(item order by position) from places),'[]'::jsonb)
  ) into v_ranked_snapshot
  from capture c;

  return coalesce(v_payload,jsonb_build_object('version','v23.6.357','scope_key',v_scope,'rows','[]'::jsonb))
         || jsonb_build_object('cache_refreshed_at',v_refreshed,'cache_mode',true,'ranked_snapshot',v_ranked_snapshot);
end;
$function$;
