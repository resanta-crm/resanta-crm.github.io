set local lock_timeout = '3s';
set local statement_timeout = '60s';
create function triovist_listing_ai.run_research()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  dataset jsonb;
  batch text;
  captured_at timestamptz;
  report jsonb;
  rules_version constant text := '2026-12-16.2';
begin
  if not pg_try_advisory_xact_lock(49210,1) then return 'already_running'; end if;
  if not exists (select 1 from triovist_listing_ai.settings where enabled) then return 'disabled'; end if;

  dataset := triovist_listing_ai.research_input();
  captured_at := (dataset->>'source_at')::timestamptz;
  if captured_at is null or jsonb_array_length(dataset->'rows') = 0 then return 'no_snapshot'; end if;
  batch := encode(sha256(convert_to(rules_version || dataset::text,'UTF8')),'hex');
  if exists (select 1 from triovist_listing_ai.research where batch_id=batch) then return 'already_current'; end if;

  with observations as materialized (
    select row_key,sku,product_name,category,subgroup,keyword,card_at,card_run_id,observed_at,
      "position" as rank,prior_position,prior_at,top_run_id,in_stock,description_present,
      card_at between observed_at - interval '24 hours' and observed_at as aligned
    from jsonb_to_recordset(dataset->'rows') as j(
      row_key text,sku text,product_name text,category text,subgroup text,keyword text,
      card_at timestamptz,card_run_id uuid,observed_at timestamptz,"position" integer,
      prior_position integer,prior_at timestamptz,top_run_id uuid,in_stock boolean,description_present boolean
    )
  ),
  summaries as (
    select category,subgroup,count(distinct sku) as unique_sku,
      count(distinct sku) filter (where rank is not null) as exact_sku,
      count(*) filter (where rank is not null and prior_position is not null) as exact_pairs,
      count(*) filter (where rank < prior_position) as improved,
      count(*) filter (where rank > prior_position) as worsened,
      count(*) filter (where rank = prior_position) as unchanged,
      count(*) filter (where aligned and in_stock and rank is not null) as available_exact,
      count(*) filter (where aligned and in_stock and rank <= 10) as available_top10,
      count(*) filter (where aligned and not in_stock and rank is not null) as unavailable_exact,
      count(*) filter (where aligned and not in_stock and rank <= 10) as unavailable_top10
    from observations group by category,subgroup
  ),
  candidate_skus as (
    select distinct on (category,subgroup,sku)
      row_key,sku,product_name,category,subgroup,keyword,card_at,card_run_id,observed_at,rank as "position",
      prior_position,prior_at,top_run_id,
      case when not in_stock then 'availability' else 'content' end as signal
    from observations
    where card_at between now() - interval '3 days' and now()
      and (in_stock is false or (in_stock is true and description_present is false))
    order by category,subgroup,sku,in_stock,rank nulls last,row_key
  ),
  candidates as (
    select *,row_number() over (
      partition by category,subgroup order by signal,"position" nulls last,sku,row_key
    ) as candidate_order
    from candidate_skus
  )
  select jsonb_build_object(
    'version',rules_version,
    'hypotheses',coalesce((select jsonb_agg(to_jsonb(s) || jsonb_build_object(
      'status',case when exact_pairs=0 then 'insufficient_data' else 'observed_movement' end
    ) order by category,subgroup) from summaries s),'[]'::jsonb),
    'candidates',coalesce((select jsonb_agg(to_jsonb(c)-'candidate_order' order by category,subgroup,candidate_order)
      from candidates c where candidate_order<=2),'[]'::jsonb)
  ) into report;

  if octet_length(report::text) >= 1000000 then
    raise exception 'listing_ai_research_output_budget';
  end if;
  perform triovist_listing_ai.publish_research(batch,captured_at,report);
  return 'published';
end;
$$;

create function triovist_listing_ai.run_strategy()
returns text language plpgsql security definer set search_path = ''
as $$
declare
  source jsonb;
  batch text;
  recommendations jsonb;
begin
  if not pg_try_advisory_xact_lock(49210,2) then return 'already_running'; end if;
  if not exists (select 1 from triovist_listing_ai.settings where enabled) then return 'disabled'; end if;

  source := triovist_listing_ai.strategy_input();
  batch := source->>'batch_id';
  if batch is null then return 'no_research'; end if;
  if exists (select 1 from triovist_listing_ai.strategy where batch_id=batch) then return 'already_current'; end if;

  select coalesce(jsonb_agg(item || jsonb_build_object(
    'id',encode(sha256(convert_to(jsonb_build_array(item->>'row_key',item->>'signal',item->>'card_run_id')::text,'UTF8')),'hex'),
    'title',case when item->>'signal'='availability' then 'Проверить витринное наличие' else 'Проверить описание карточки' end,
    'reason',case when item->>'signal'='availability' then 'Парсер карточки зафиксировал отсутствие товара.'
      else 'У доступного товара парсер зафиксировал отсутствие описания.' end,
    'action',case when item->>'signal'='availability' then 'Сверить доступный остаток и статус предложения. Зафиксировать время восстановления наличия.'
      else 'Открыть карточку и проверить описание. При подтверждении подготовить точный текст по характеристикам.' end,
    'guard',case when item->>'signal'='availability' then 'Сначала подтвердить фактический запас и выполнимый срок доставки.'
      else 'Для оценки менять только описание и фиксировать дату публикации.' end,
    'evaluation','Сопоставить позиции и доступность до и после в той же фразе. При пропуске наблюдения результат неизвестен.'
  ) order by ordinal),'[]'::jsonb) into recommendations
  from jsonb_array_elements(source->'report'->'candidates') with ordinality as c(item,ordinal)
  where item->>'signal' in ('availability','content') and
    (item->>'card_at')::timestamptz between now() - interval '3 days' and now();

  if octet_length(recommendations::text) >= 1000000 then
    raise exception 'listing_ai_strategy_output_budget';
  end if;
  perform triovist_listing_ai.publish_strategy(batch,recommendations);
  return 'published';
end;
$$;

revoke all on function triovist_listing_ai.run_research(),triovist_listing_ai.run_strategy()
  from public,anon,authenticated,service_role;
grant execute on function triovist_listing_ai.run_research() to triovist_listing_researcher;
grant execute on function triovist_listing_ai.run_strategy() to triovist_listing_strategist;
grant triovist_listing_researcher,triovist_listing_strategist to postgres with set true;

-- The existing Supabase Scheduler uses UTC. Provision the schedule separately
-- from enabling the owner account, so schema and UI can be verified first.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('triovist-listing-ai-research','41 7 * * *',$job$
      set statement_timeout = '30s';
      set lock_timeout = '3s';
      set role triovist_listing_researcher;
      select triovist_listing_ai.run_research();
    $job$);
    perform cron.schedule('triovist-listing-ai-strategy','51 7 * * *',$job$
      set statement_timeout = '20s';
      set lock_timeout = '3s';
      set role triovist_listing_strategist;
      select triovist_listing_ai.run_strategy();
    $job$);
  end if;
end;
$$;
