-- Keep the capture tables and history intact. Scope all competitor reads to an eligible market.
create function public.triovist_market_brand_key_v1(p_brand text)
returns text
language sql immutable parallel safe
set search_path = ''
as $$
  select pg_catalog.regexp_replace(
    pg_catalog.lower(normalize(coalesce(p_brand,''), NFKD)),
    '[^[:alnum:]]', '', 'g'
  )
$$;

create function public.triovist_market_includes_brand_v1(p_brand text)
returns boolean
language sql immutable parallel safe
set search_path = ''
as $$
  select public.triovist_market_brand_key_v1(p_brand) <> all(array[
    'bosch','bosh','бош','босх','makita','макита','stihl','shtil','штиль',
    'holzfforma','holzforma','хольцформа','холзформа','husqvarna','хускварна','гусqварна','хусqварна',
    'karcher','kaercher','керхер','кархер','senix','сеникс','efco','эфко','ефко',
    'greenworks','гринворкс','resanta','ресанта','huter','хутер','хютер','хутэр',
    'vikhr','vihr','vihр','вихрь','вихр','eurolux','еуролюкс','евролюкс'
  ])
$$;

create function public.triovist_market_includes_record_v1(p_profile text,p_brand text,p_name text,p_url text)
returns boolean
language sql immutable parallel safe
set search_path = ''
as $$
  with title as (
    select regexp_replace(translate(lower(coalesce(p_name,'')),'ё','е'),'[^[:alnum:]]+',' ','g') as value
  )
  select
    public.triovist_market_includes_brand_v1(coalesce(nullif(btrim(p_brand),''),
      substring(split_part(p_url,'?',1) from '_([[:alpha:]]+)(?:_[0-9]+)?[.]html$')))
    and case p_profile
      when 'fecal_pump' then value ~ 'насос' and value ~ '\mфекальн(ый|ая|ое|ые|ого|ой|ых|ому|ым|ыми|ую|ом)\M'
      when 'drainage_pump' then value ~ 'дренаж' and value !~ '\mфекальн(ый|ая|ое|ые|ого|ой|ых|ому|ым|ыми|ую|ом)\M'
      when 'battery_pruner' then value ~ 'секатор' and value !~ 'кусторез|ножниц|сучкорез|ручной|механический|пневматическ|\m(пила|пилой|пилу)\M'
      when 'earth_auger' then value ~ '\m(мотобур|бензобур|землебур|earth auger)'
        and value !~ '^((комплект|набор) )?(шнек|удлинител|буры? для)'
      when 'sprayer' then value ~ 'опрыскив' and value !~ 'помпов|пульверизатор|механическ|ручной насос'
        and (value !~ '\mручн' or value ~ 'аккумулятор|бензин')
      else true
    end
  from title
$$;

create view public.triovist_market_eligible_products_v1 with (security_invoker = true) as
select p.* from public.triovist_market_products_current_v1 p
join public.triovist_market_scopes_v1 s using (scope_key)
where s.enabled and public.triovist_market_includes_record_v1(s.profile_key,p.brand,p.model,p.product_url);

create view public.triovist_market_eligible_positions_v1 with (security_invoker = true) as
select p.* from public.triovist_market_comp_position_current_v236352 p
join public.triovist_market_scopes_v1 s using (scope_key)
where s.enabled and public.triovist_market_includes_record_v1(s.profile_key,p.brand,p.model,p.product_url);

create view public.triovist_market_eligible_analysis_v1 with (security_invoker = true) as
select a.* from public.triovist_market_analysis_current_v1 a
join public.triovist_market_eligible_products_v1 p using (scope_key,product_key);

create view public.triovist_market_eligible_gaps_v1 with (security_invoker = true) as
select g.* from public.triovist_market_gaps_current_v1 g
join public.triovist_market_eligible_products_v1 p using (scope_key,product_key);

revoke all on public.triovist_market_eligible_products_v1,public.triovist_market_eligible_analysis_v1,
  public.triovist_market_eligible_gaps_v1,public.triovist_market_eligible_positions_v1 from public,anon,authenticated;
grant select on public.triovist_market_eligible_products_v1,public.triovist_market_eligible_positions_v1 to service_role;

create table public.triovist_market_profile_method_v1 (
  profile_key text primary key,
  rules jsonb not null check (jsonb_typeof(rules)='array'),
  notes jsonb not null default '[]'::jsonb check (jsonb_typeof(notes)='array')
);
alter table public.triovist_market_profile_method_v1 enable row level security;
revoke all on public.triovist_market_profile_method_v1 from public,anon,authenticated;
grant select,insert,update on public.triovist_market_profile_method_v1 to service_role;

CREATE OR REPLACE FUNCTION public.triovist_market_dashboard_v236306()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_actor record;
  result jsonb;
begin
  select * into v_actor from public.triovist_content_actor();

  if v_actor.actor_email is null or v_actor.actor_email not in (
    'payushin_ar@resanta.ru',
    'sidarovich_kn@resanta.ru',
    'aleksandrenko_av@resanta.ru',
    'krishtal_na@resanta.ru'
  ) then
    raise exception 'Нет доступа к конкурентам 21vek' using errcode='42501';
  end if;

  with configured_profiles as (
    select distinct profile_key
    from public.triovist_market_competitor_priority_v1
    where active and priority='main'
  ),
  primary_cmp as (
    select cmp.scope_key,cmp.product_key,cmp.our_sku,cmp.our_price,cmp.mrc_byn,
           cmp.mrc_delta_byn,cmp.mrc_delta_pct,cmp.price_delta_byn,cmp.price_delta_pct,
           cmp.similarity_score,cmp.analog_grade,cmp.competitiveness_score,cmp.status,cmp.data_incomplete
    from public.triovist_market_eligible_analysis_v1 cmp
    where cmp.is_primary
  ),
  products_tagged as (
    select p.scope_key,p.product_key,p.brand,p.model,p.product_url,p.external_id,
           p.page_no,p.position,p.current_price,p.in_stock,p.product_rating,p.review_count,
           s.profile_key,s.source_category,s.source_subgroup,
      case
        when cp.profile_key is null then true
        when pr.priority='main' and pr.active then true
        else false
      end as is_main_competitor
    from public.triovist_market_eligible_products_v1 p
    join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key
    left join configured_profiles cp on cp.profile_key=s.profile_key
    left join public.triovist_market_competitor_priority_v1 pr
      on pr.profile_key=s.profile_key
     and pr.brand_norm=lower(trim(coalesce(p.brand,'')))
     and pr.active
    where p.error_text is null and s.enabled
  ),
  brand_map as (
    select z.scope_key,
      jsonb_agg(jsonb_build_object(
        'brand',z.brand,'models',z.models,'best_position',z.best_position,
        'avg_position',z.avg_position,'share_pct',z.share_pct,
        'is_main_competitor',z.is_main_competitor
      ) order by z.models desc,z.best_position) brands
    from (
      select pt.scope_key,
        coalesce(nullif(pt.brand,''),'Не определён') brand,
        count(*) models,min(pt.position) best_position,
        round(avg(pt.position)::numeric,1) avg_position,
        round(count(*)*100.0/sum(count(*)) over(partition by pt.scope_key),1) share_pct,
        bool_or(pt.is_main_competitor) is_main_competitor
      from products_tagged pt
      group by pt.scope_key,coalesce(nullif(pt.brand,''),'Не определён')
    ) z
    group by z.scope_key
  ),
  scope_counts as (
    select scope_key,count(*) competitors,
           count(*) filter (where is_main_competitor) main_competitors
    from products_tagged group by scope_key
  ),
  gap_counts as (
    select scope_key,count(*) gaps
    from public.triovist_market_eligible_gaps_v1 group by scope_key
  ),
  scopes as (
    select jsonb_agg(jsonb_build_object(
      'scope_key',s.scope_key,'category',s.source_category,'subgroup',s.source_subgroup,
      'search_query',s.search_query,'profile_key',s.profile_key,'own_sku_count',s.own_sku_count,
      'competitors',coalesce(sc.competitors,0),'main_competitors',coalesce(sc.main_competitors,0),
      'brands',coalesce(b.brands,'[]'::jsonb),'gaps',coalesce(gc.gaps,0)
    ) order by s.source_category,s.source_subgroup) j
    from public.triovist_market_scopes_v1 s
    left join brand_map b on b.scope_key=s.scope_key
    left join scope_counts sc on sc.scope_key=s.scope_key
    left join gap_counts gc on gc.scope_key=s.scope_key
    where s.enabled
  ),
  rows as (
    select jsonb_agg(jsonb_build_object(
      'scope_key',pt.scope_key,'subgroup',pt.source_subgroup,'profile_key',pt.profile_key,
      'product_key',pt.product_key,'brand',pt.brand,'model',pt.model,'product_url',pt.product_url,
      'external_id',pt.external_id,'page_no',pt.page_no,'position',pt.position,
      'competitor_price',pt.current_price,'in_stock',pt.in_stock,'rating',pt.product_rating,
      'review_count',pt.review_count,'is_main_competitor',pt.is_main_competitor,
      'competitor_role',case when pt.is_main_competitor then 'main' else 'market_reference' end,
      'our_sku',cmp.our_sku,'our_product_name',o.product_name,'our_product_url',o.product_url,
      'our_price',cmp.our_price,'mrc_byn',cmp.mrc_byn,'mrc_delta_byn',cmp.mrc_delta_byn,
      'mrc_delta_pct',cmp.mrc_delta_pct,'price_delta_byn',cmp.price_delta_byn,
      'price_delta_pct',cmp.price_delta_pct,'similarity_score',cmp.similarity_score,
      'analog_grade',cmp.analog_grade,'competitiveness_score',cmp.competitiveness_score,
      'status',cmp.status,'data_incomplete',coalesce(cmp.data_incomplete,false),'is_gap',(g.product_key is not null),'gap_reason',g.reason,
      'best_similarity',g.best_similarity
    ) order by pt.scope_key,pt.position) j
    from products_tagged pt
    left join primary_cmp cmp on cmp.scope_key=pt.scope_key and cmp.product_key=pt.product_key
    left join public.triovist_market_own_specs_current_v1 o on o.sku=cmp.our_sku
    left join public.triovist_market_eligible_gaps_v1 g on g.scope_key=pt.scope_key and g.product_key=pt.product_key
  ),
  lr as (
    select to_jsonb(r) j
    from public.triovist_market_runs_v1 r
    order by r.started_at desc limit 1
  ),
  sv as (
    select
      (select count(*) from public.triovist_market_scopes_v1 where enabled) scopes,
      (select count(*) from products_tagged) products,
      (select count(*) from products_tagged where is_main_competitor) main_products,
      (select count(*) from products_tagged where not is_main_competitor) market_reference_products,
      (select count(distinct lower(brand)) from products_tagged where nullif(brand,'') is not null) brands,
      (select count(*) from primary_cmp cmp join products_tagged p using(scope_key,product_key)
       where p.is_main_competitor and cmp.status='ours_stronger') ours_stronger,
      (select count(*) from primary_cmp cmp join products_tagged p using(scope_key,product_key)
       where p.is_main_competitor and cmp.status='parity') parity,
      (select count(*) from primary_cmp cmp join products_tagged p using(scope_key,product_key)
       where p.is_main_competitor and cmp.status='competitor_stronger') competitor_stronger,
      (select count(*) from public.triovist_market_eligible_gaps_v1) gaps,
      (select count(*) from primary_cmp cmp join products_tagged p using(scope_key,product_key)
       where p.is_main_competitor and coalesce(cmp.mrc_delta_pct,0)<0) below_mrc
  )
  select jsonb_build_object(
    'version','v23.6.306','actor_email',v_actor.actor_email,'full_market_access',true,
    'allowed_users',jsonb_build_array('Паюшин','Сидорович','Александренко','Кришталь'),
    'price_history_days',jsonb_build_array(3,7,10,14,20,30),
    'summary',jsonb_build_object(
      'scopes',sv.scopes,'products',sv.products,'main_products',sv.main_products,
      'market_reference_products',sv.market_reference_products,'brands',sv.brands,
      'ours_stronger',sv.ours_stronger,'parity',sv.parity,
      'competitor_stronger',sv.competitor_stronger,'gaps',sv.gaps,'below_mrc',sv.below_mrc
    ),
    'last_run',(select j from lr),
    'scopes',coalesce((select j from scopes),'[]'::jsonb),
    'rows',coalesce((select j from rows),'[]'::jsonb)
  ) into result from sv;

  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_dashboard_scope_v236357(p_scope_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_scope text := btrim(coalesce(p_scope_key,''));
  v_payload jsonb;
  v_refreshed timestamptz;
  v_ranked_snapshot jsonb;
  v_method jsonb;
  v_own_alternatives jsonb;
begin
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
      left join public.triovist_market_eligible_analysis_v1 alternative
        on alternative.scope_key=v_scope and alternative.product_key=x.row_data->>'product_key'
       and alternative.our_sku=x.row_data->>'our_sku' and alternative.is_primary
       and alternative.status='conditional_alternative'
      cross join lateral (select nullif(x.row_data->>'our_price', '')::numeric our_price) p
      where exists (
        select 1 from public.triovist_market_eligible_products_v1 eligible
        where eligible.scope_key=v_scope and eligible.product_key=x.row_data->>'product_key'
      )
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
    select p.position,p.product_key,null::text sku,p.brand,p.model product_name,p.product_url,p.current_price,
      not public.triovist_market_includes_record_v1(s.profile_key,p.brand,p.model,p.product_url) excluded
    from capture c
    join public.triovist_market_products_current_v1 p
      on p.scope_key=v_scope and p.run_id=c.run_id and p.observed_at=c.observed_at and p.search_query=c.search_query
    join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key
    where p.position between 1 and 120
    union all
    select p.position,null::text,p.sku,p.brand,p.product_name,p.product_url,p.current_price,false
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
    select position, case
      when count(*)=1 and bool_or(excluded) then jsonb_build_object('position',position,'excluded',true)
      when count(*)=1 then jsonb_agg(to_jsonb(h))->0
      else jsonb_build_object('position',position)
    end item
    from hits h
    group by position
  )
  select jsonb_build_object(
    'observed_at',c.observed_at,'search_query',c.search_query,
    'rows',coalesce((select jsonb_agg(item order by position) from places),'[]'::jsonb)
  ) into v_ranked_snapshot
  from capture c;

  select jsonb_build_object(
      'rules',coalesce(m.rules, (
        select jsonb_agg(jsonb_build_object('spec_key',r.spec_key,'label',r.label,'unit',r.unit,'weight',r.weight,'critical',r.critical)
          order by r.weight desc,r.spec_key)
        from public.triovist_market_rules_v1 r where r.profile_key=s.profile_key
      ),'[]'::jsonb),
      'notes',coalesce(m.notes,'[]'::jsonb)
    ) into v_method
    from public.triovist_market_scopes_v1 s
    left join public.triovist_market_profile_method_v1 m using (profile_key)
    where s.scope_key=v_scope;

  -- Add one verified candidate for own SKUs missing from the competitor-first list.
  with best_by_sku as (
    select distinct on (a.our_sku) a.*
    from public.triovist_market_eligible_analysis_v1 a
    where a.scope_key=v_scope and not a.is_primary and not a.data_incomplete
      and a.analog_grade in ('direct','close','conditional')
      and not exists (
        select 1 from public.triovist_market_eligible_analysis_v1 primary_match
        where primary_match.scope_key=a.scope_key and primary_match.our_sku=a.our_sku
          and primary_match.is_primary and not primary_match.data_incomplete
      )
    order by a.our_sku,
      case a.analog_grade when 'direct' then 1 when 'close' then 2 else 3 end,
      a.similarity_score desc nulls last,a.product_key
  )
  select coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object(
      'profile_key',s.profile_key,'subgroup',s.source_subgroup,
      'brand',p.brand,'model',p.model,'product_url',p.product_url,
      'position',p.position,'in_stock',p.in_stock,'observed_at',p.observed_at,
      'specs_fetched_at',p.specs_fetched_at,'our_specs_fetched_at',o.specs_fetched_at,
      'our_product_name',o.product_name,'our_product_url',o.product_url,
      'is_main_competitor',not exists (select 1 from public.triovist_market_competitor_priority_v1 pr
        where pr.profile_key=s.profile_key and pr.priority='main' and pr.active)
        or exists (select 1 from public.triovist_market_competitor_priority_v1 pr
        where pr.profile_key=s.profile_key and pr.priority='main' and pr.active
          and pr.brand_norm=lower(trim(coalesce(p.brand,'')))),
      'mrc_byn',nullif(m.mrc_byn,0),'mrc_source_file',m.source_file,'mrc_effective_date',m.effective_date,
      'mrc_delta_byn',case when m.mrc_byn>0 and a.our_price>0 then round(a.our_price-m.mrc_byn,2) end,
      'mrc_delta_pct',case when m.mrc_byn>0 and a.our_price>0 then round((a.our_price-m.mrc_byn)*100/m.mrc_byn,2) end
    ) order by a.our_sku), '[]'::jsonb)
  into v_own_alternatives
  from best_by_sku a
  join public.triovist_market_scopes_v1 s using (scope_key)
  join public.triovist_market_eligible_products_v1 p using (scope_key,product_key)
  left join public.triovist_market_own_specs_current_v1 o on o.sku=a.our_sku
  left join public.triovist_mrc_current m on m.sku=a.our_sku;

  return coalesce(v_payload,jsonb_build_object('version','v23.6.357','scope_key',v_scope,'rows','[]'::jsonb))
         || jsonb_build_object('cache_refreshed_at',v_refreshed,'cache_mode',true,'ranked_snapshot',v_ranked_snapshot,'comparison_method',v_method,'own_alternatives',v_own_alternatives);
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_state_counts_v236369(p_scope text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email',''));
  v_scopes jsonb;
  v_summary jsonb;
begin
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Недостаточно прав' using errcode='42501';
  end if;

  with primary_cmp as (
    select scope_key,product_key,our_sku,data_incomplete,analog_grade
    from public.triovist_market_eligible_analysis_v1
    where is_primary
  ),
  states as (
    select p.scope_key,p.product_key,
           case
             when g.product_key is not null then 'confirmed_gap'
             when c.our_sku is null or coalesce(c.data_incomplete,false) then 'insufficient_data'
             when c.analog_grade='conditional' then 'conditional_alternative'
             when c.analog_grade in ('direct','close') then 'analog_found'
             else 'insufficient_data'
           end as analysis_state
    from public.triovist_market_eligible_products_v1 p
    left join primary_cmp c using(scope_key,product_key)
    left join public.triovist_market_eligible_gaps_v1 g using(scope_key,product_key)
    join public.triovist_market_scopes_v1 s using (scope_key)
    where s.enabled and (p_scope is null or p.scope_key=p_scope)
  ),
  counts as (
    select scope_key,
           count(*) as products,
           count(*) filter (where analysis_state='analog_found') as analog_found,
           count(*) filter (where analysis_state='conditional_alternative') as conditional_alternatives,
           count(*) filter (where analysis_state='insufficient_data') as insufficient_data,
           count(*) filter (where analysis_state='confirmed_gap') as confirmed_gaps
    from states group by scope_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'scope_key',scope_key,
           'competitors',products,
           'analog_found',analog_found,
           'conditional_alternatives',conditional_alternatives,
           'insufficient_data',insufficient_data,
           'confirmed_gaps',confirmed_gaps
         ) order by scope_key),'[]'::jsonb)
  into v_scopes
  from counts;

  with primary_cmp as (
    select scope_key,product_key,our_sku,data_incomplete,analog_grade
    from public.triovist_market_eligible_analysis_v1
    where is_primary
  ),
  states as (
    select p.scope_key,
           case
             when g.product_key is not null then 'confirmed_gap'
             when c.our_sku is null or coalesce(c.data_incomplete,false) then 'insufficient_data'
             when c.analog_grade='conditional' then 'conditional_alternative'
             when c.analog_grade in ('direct','close') then 'analog_found'
             else 'insufficient_data'
           end as analysis_state
    from public.triovist_market_eligible_products_v1 p
    left join primary_cmp c using(scope_key,product_key)
    left join public.triovist_market_eligible_gaps_v1 g using(scope_key,product_key)
    join public.triovist_market_scopes_v1 s using (scope_key)
    where s.enabled and (p_scope is null or p.scope_key=p_scope)
  )
  select jsonb_build_object(
           'products',count(*),
           'analog_found',count(*) filter (where analysis_state='analog_found'),
           'conditional_alternatives',count(*) filter (where analysis_state='conditional_alternative'),
           'insufficient_data',count(*) filter (where analysis_state='insufficient_data'),
           'confirmed_gaps',count(*) filter (where analysis_state='confirmed_gap')
         )
  into v_summary
  from states;

  return jsonb_build_object('version','v23.6.369','summary',v_summary,'scopes',v_scopes);
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_competitor_detail_v236306(p_scope_key text, p_product_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_actor record;
  result jsonb;
begin
  select * into v_actor from public.triovist_content_actor();
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Нет доступа к конкурентам 21vek' using errcode='42501';
  end if;

  select jsonb_build_object(
    'scope_key',p.scope_key,'product_key',p.product_key,
    'our_sku',cmp.our_sku,'advantages',coalesce(cmp.advantages,'[]'::jsonb),
    'disadvantages',coalesce(cmp.disadvantages,'[]'::jsonb),
    'recommendation',cmp.recommendation,
    'our_specs',coalesce(cmp.our_specs,'{}'::jsonb),
    'competitor_specs',coalesce(cmp.competitor_specs,p.specs_normalized,'{}'::jsonb),
    'gap_reason',g.reason,'best_similarity',g.best_similarity,
    'specs_fetched_at',p.specs_fetched_at,'our_specs_fetched_at',o.specs_fetched_at
  ) into result
  from public.triovist_market_eligible_products_v1 p
  join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key and s.enabled
  left join public.triovist_market_eligible_analysis_v1 cmp
    on cmp.scope_key=p.scope_key and cmp.product_key=p.product_key and cmp.is_primary
  left join public.triovist_market_eligible_gaps_v1 g
    on g.scope_key=p.scope_key and g.product_key=p.product_key
  left join public.triovist_market_own_specs_current_v1 o on o.sku=cmp.our_sku
  where p.scope_key=p_scope_key and p.product_key=p_product_key
  limit 1;

  return coalesce(result,jsonb_build_object('scope_key',p_scope_key,'product_key',p_product_key));
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_competitor_history_scope_v236357(p_scope_key text, p_days integer DEFAULT 7)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  a record;
  v_scope text := btrim(coalesce(p_scope_key,''));
  v_days integer;
  result jsonb;
begin
  select * into a from public.triovist_content_actor();
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Нет доступа к конкурентам 21vek' using errcode='42501';
  end if;
  if v_scope='' then
    return jsonb_build_object('version','v23.6.357','days',7,'rows','[]'::jsonb);
  end if;
  v_days:=case when p_days in (3,7,10,14,20,30) then p_days else 7 end;

  with price_hist as (
    select distinct on (x.product_key) x.product_key,x.current_price as past_price
    from public.triovist_market_product_snapshots_v1 x
    where x.scope_key=v_scope
      and x.observed_at <= now()-make_interval(days=>v_days)
      and x.error_text is null and x.current_price is not null and x.current_price>0
    order by x.product_key,x.observed_at desc
  ),
  pos7 as (
    select distinct on (x.product_key) x.product_key,x.position as position_7d
    from public.triovist_market_product_snapshots_v1 x
    where x.scope_key=v_scope and x.observed_at <= now()-interval '7 days' and x.error_text is null
    order by x.product_key,x.observed_at desc
  ),
  pos30 as (
    select distinct on (x.product_key) x.product_key,x.position as position_30d
    from public.triovist_market_product_snapshots_v1 x
    where x.scope_key=v_scope and x.observed_at <= now()-interval '30 days' and x.error_text is null
    order by x.product_key,x.observed_at desc
  ),
  current_products as (
    select p.product_key
    from public.triovist_market_eligible_products_v1 p
    join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key
    where p.scope_key=v_scope and p.error_text is null and s.enabled
  )
  select jsonb_build_object(
    'version','v23.6.357','scope_key',v_scope,'days',v_days,
    'rows',coalesce(jsonb_agg(jsonb_build_object(
      'scope_key',v_scope,'product_key',c.product_key,'past_price',ph.past_price,
      'position_7d',p7.position_7d,'position_30d',p30.position_30d
    )),'[]'::jsonb)
  ) into result
  from current_products c
  left join price_hist ph using(product_key)
  left join pos7 p7 using(product_key)
  left join pos30 p30 using(product_key);

  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_export_v236224(p_kind text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_actor record;
  k text:=lower(trim(coalesce(p_kind,'')));
  off int:=greatest(coalesce(p_offset,0),0);
  lim int:=least(greatest(coalesce(p_limit,500),1),500);
  rowsj jsonb:='[]'::jsonb;
  totaln int:=0;
begin
  select * into v_actor from public.triovist_content_actor();
  if v_actor.actor_email is null or v_actor.actor_email not in (
    'payushin_ar@resanta.ru','sidarovich_kn@resanta.ru',
    'aleksandrenko_av@resanta.ru','krishtal_na@resanta.ru'
  ) then
    raise exception 'Нет доступа к выгрузке конкурентов 21vek' using errcode='42501';
  end if;

  if k='comparison' then
    select count(*) into totaln
    from public.triovist_market_eligible_analysis_v1 cmp
    where cmp.is_primary;

    with q as (
      select s.source_category as "Группа",s.source_subgroup as "Подгруппа",
        cmp.our_sku as "Наш SKU",o.product_name as "Наш товар",cmp.mrc_byn as "МРЦ",
        cmp.our_price as "Наша цена",cmp.mrc_delta_pct as "Отклонение МРЦ %",
        p.brand as "Бренд конкурента",p.model as "Модель конкурента",p.position as "Позиция",
        p.page_no as "Страница",p.current_price as "Цена конкурента",
        cmp.price_delta_pct as "Разница цены %",cmp.similarity_score as "Сопоставимость %",
        cmp.analog_grade as "Класс аналога",cmp.advantages as "Наши преимущества",
        cmp.disadvantages as "Преимущества конкурента",cmp.status as "Итог",
        cmp.recommendation as "Рекомендация",o.product_url as "Ссылка наша",
        p.product_url as "Ссылка конкурента"
      from public.triovist_market_eligible_analysis_v1 cmp
      join public.triovist_market_eligible_products_v1 p
        on p.scope_key=cmp.scope_key and p.product_key=cmp.product_key
      join public.triovist_market_scopes_v1 s on s.scope_key=cmp.scope_key
      left join public.triovist_market_own_specs_current_v1 o on o.sku=cmp.our_sku
      where cmp.is_primary
      order by s.source_category,s.source_subgroup,p.position
      offset off limit lim
    )
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj from q x;

  elsif k='raw' then
    select count(*) into totaln from public.triovist_market_eligible_products_v1;

    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj
    from (
      select s.source_category as "Группа",s.source_subgroup as "Подгруппа",p.search_query as "Запрос 21vek",
        p.position as "Позиция",p.page_no as "Страница",p.brand as "Бренд",p.model as "Модель",
        p.external_id as "ID 21vek",p.current_price as "Цена",p.base_price as "Старая цена",
        p.in_stock as "В наличии",p.product_rating as "Рейтинг",p.review_count as "Отзывы",
        p.specs_normalized as "Характеристики",p.observed_at as "Проверено",p.product_url as "Ссылка",
        p.error_text as "Ошибка"
      from public.triovist_market_eligible_products_v1 p
      join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key
      order by s.source_category,s.source_subgroup,p.position
      offset off limit lim
    ) x;

  elsif k='gaps' then
    select count(*) into totaln from public.triovist_market_eligible_gaps_v1;

    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj
    from (
      select s.source_category as "Группа",s.source_subgroup as "Подгруппа",p.brand as "Бренд",
        p.model as "Модель",p.position as "Позиция",p.current_price as "Цена конкурента",
        g.best_similarity as "Лучшее совпадение %",g.reason as "Причина",p.product_url as "Ссылка конкурента"
      from public.triovist_market_eligible_gaps_v1 g
      join public.triovist_market_eligible_products_v1 p
        on p.scope_key=g.scope_key and p.product_key=g.product_key
      join public.triovist_market_scopes_v1 s on s.scope_key=g.scope_key
      order by s.source_category,s.source_subgroup,p.position
      offset off limit lim
    ) x;

  elsif k='errors' then
    select count(*) into totaln
    from public.triovist_market_eligible_products_v1
    where error_text is not null;

    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj
    from (
      select s.source_category as "Группа",s.source_subgroup as "Подгруппа",p.position as "Позиция",
        p.brand as "Бренд",p.model as "Модель",p.product_url as "Ссылка",p.error_text as "Ошибка",
        p.observed_at as "Проверено"
      from public.triovist_market_eligible_products_v1 p
      join public.triovist_market_scopes_v1 s on s.scope_key=p.scope_key
      where p.error_text is not null
      order by s.source_category,s.source_subgroup,p.position
      offset off limit lim
    ) x;

  elsif k='summary' then
    select count(*) into totaln
    from public.triovist_market_scopes_v1
    where enabled;

    with brands as (
      select scope_key,string_agg(brand||' — '||cnt,', ' order by cnt desc,brand) brands
      from (
        select scope_key,coalesce(nullif(brand,''),'Не определён') brand,count(*) cnt
        from public.triovist_market_eligible_products_v1
        where error_text is null
        group by scope_key,coalesce(nullif(brand,''),'Не определён')
      ) b
      group by scope_key
    )
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj
    from (
      select s.source_category as "Группа",s.source_subgroup as "Подгруппа",s.own_sku_count as "Наших SKU",
        (select count(*) from public.triovist_market_eligible_products_v1 p
          where p.scope_key=s.scope_key and p.error_text is null) as "Конкурентов",
        coalesce(b.brands,'') as "Бренды TOP-2",
        (select count(*) from public.triovist_market_eligible_analysis_v1 cmp
          where cmp.scope_key=s.scope_key and cmp.is_primary and cmp.status='ours_stronger') as "Мы сильнее",
        (select count(*) from public.triovist_market_eligible_analysis_v1 cmp
          where cmp.scope_key=s.scope_key and cmp.is_primary and cmp.status='parity') as "Паритет",
        (select count(*) from public.triovist_market_eligible_analysis_v1 cmp
          where cmp.scope_key=s.scope_key and cmp.is_primary and cmp.status='competitor_stronger') as "Конкурент сильнее",
        (select count(*) from public.triovist_market_eligible_gaps_v1 g
          where g.scope_key=s.scope_key) as "Пробелы ассортимента",
        (select count(*) from public.triovist_market_eligible_analysis_v1 cmp
          where cmp.scope_key=s.scope_key and cmp.is_primary and coalesce(cmp.mrc_delta_pct,0)<0) as "Ниже МРЦ"
      from public.triovist_market_scopes_v1 s
      left join brands b on b.scope_key=s.scope_key
      where s.enabled
      order by s.source_category,s.source_subgroup
      offset off limit lim
    ) x;
  else
    raise exception 'Unknown export kind' using errcode='22023';
  end if;

  return jsonb_build_object(
    'kind',k,'rows',rowsj,'total',totaln,'offset',off,'limit',lim,
    'has_more',(off+jsonb_array_length(rowsj)<totaln)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_export_v236343(p_kind text, p_offset integer DEFAULT 0, p_limit integer DEFAULT 500)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_actor record;
  k text:=lower(trim(coalesce(p_kind,'')));
  off int:=greatest(coalesce(p_offset,0),0);
  lim int:=least(greatest(coalesce(p_limit,500),1),500);
  rowsj jsonb:='[]'::jsonb;
  totaln int:=0;
begin
  select * into v_actor from public.triovist_content_actor();
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Нет доступа к выгрузке конкурентов 21vek' using errcode='42501';
  end if;

  if k='comparison' then
    select count(*) into totaln
    from public.triovist_market_eligible_analysis_v1 cmp
    where cmp.is_primary;

    with q as (
      select
        s.source_category as "Группа",
        s.source_subgroup as "Подгруппа",
        cmp.our_sku as "Наш SKU",
        o.product_name as "Наш товар",
        op.position as "Позиция нашего SKU",
        op.page_no as "Страница нашего SKU",
        case
          when op.listing_state='top120' and op.position between 1 and 60 then 'TOP-60'
          when op.listing_state='top120' and op.position between 61 and 120 then '61-120'
          when op.listing_state='outside_top120' then 'Вне TOP-120'
          when op.listing_state='no_card' then 'Нет карточки'
          else coalesce(op.listing_state,'Нет данных')
        end as "Статус нашего листинга",
        op.observed_at as "Наш листинг проверен",
        cmp.mrc_byn as "МРЦ",
        cmp.our_price as "Наша цена",
        cmp.mrc_delta_pct as "Отклонение МРЦ %",
        p.brand as "Бренд конкурента",
        p.model as "Модель конкурента",
        p.position as "Позиция конкурента",
        p.page_no as "Страница конкурента",
        p.current_price as "Цена конкурента",
        cmp.price_delta_pct as "Разница цены %",
        cmp.similarity_score as "Сопоставимость %",
        cmp.analog_grade as "Класс аналога",
        cmp.advantages as "Наши преимущества",
        cmp.disadvantages as "Преимущества конкурента",
        cmp.status as "Итог",
        cmp.recommendation as "Рекомендация",
        o.product_url as "Ссылка наша",
        p.product_url as "Ссылка конкурента"
      from public.triovist_market_eligible_analysis_v1 cmp
      join public.triovist_market_eligible_products_v1 p
        on p.scope_key=cmp.scope_key and p.product_key=cmp.product_key
      join public.triovist_market_scopes_v1 s on s.scope_key=cmp.scope_key
      left join public.triovist_market_own_specs_current_v1 o on o.sku=cmp.our_sku
      left join public.triovist_market_own_positions_current_v1 op
        on op.scope_key=cmp.scope_key and trim(op.sku)=trim(cmp.our_sku)
      where cmp.is_primary
      order by s.source_category,s.source_subgroup,p.position
      offset off limit lim
    )
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj from q x;

  elsif k='own_listing' then
    select count(*) into totaln
    from public.triovist_market_own_positions_current_v1 op
    join public.triovist_market_scopes_v1 s on s.scope_key=op.scope_key
    where s.enabled;

    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into rowsj
    from (
      select
        s.source_category as "Группа",
        s.source_subgroup as "Подгруппа",
        op.sku as "Наш SKU",
        op.product_name as "Наш товар",
        op.position as "Позиция",
        op.page_no as "Страница",
        case
          when op.listing_state='top120' and op.position between 1 and 30 then 'TOP-30'
          when op.listing_state='top120' and op.position between 31 and 60 then '31-60'
          when op.listing_state='top120' and op.position between 61 and 120 then '61-120'
          when op.listing_state='outside_top120' then 'Вне TOP-120'
          when op.listing_state='no_card' then 'Нет карточки'
          else coalesce(op.listing_state,'Нет данных')
        end as "Статус листинга",
        op.current_price as "Цена 21vek",
        op.in_stock as "В наличии",
        op.observed_at as "Проверено",
        op.product_url as "Ссылка"
      from public.triovist_market_own_positions_current_v1 op
      join public.triovist_market_scopes_v1 s on s.scope_key=op.scope_key
      where s.enabled
      order by s.source_category,s.source_subgroup,op.position nulls last,op.sku
      offset off limit lim
    ) x;

  else
    return public.triovist_market_export_v236224(k,off,lim);
  end if;

  return jsonb_build_object(
    'kind',k,'rows',rowsj,'total',totaln,'offset',off,'limit',lim,
    'has_more',(off+jsonb_array_length(rowsj)<totaln)
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_market_competitor_positions_v236352(p_scope_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  a record;
  v_scope text:=btrim(coalesce(p_scope_key,''));
  v_rows jsonb;
  v_last_run jsonb;
begin
  select * into a from public.triovist_content_actor();
  if not public.triovist_market_access_allowed_v236377() then
    raise exception 'Нет доступа к конкурентам 21vek' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'scope_key',c.scope_key,
    'product_key',c.product_key,
    'search_query',c.search_query,
    'brand',c.brand,
    'model',c.model,
    'position',c.position,
    'page_no',c.page_no,
    'listing_state',c.listing_state,
    'current_price',c.current_price,
    'in_stock',c.in_stock,
    'observed_at',c.observed_at,
    'previous_position',c.previous_position,
    'previous_state',c.previous_state,
    'previous_observed_at',c.previous_observed_at,
    'position_delta',c.position_delta,
    'movement',c.movement,
    'changed_at',c.changed_at,
    'last_attempt_at',c.last_attempt_at,
    'last_attempt_status',c.last_attempt_status,
    'last_error',c.last_error,
    'freshness_minutes',greatest(0,floor(extract(epoch from (now()-c.observed_at))/60))::int,
    'freshness',case
      when now()-c.observed_at <= interval '4 hours' then 'fresh'
      when now()-c.observed_at <= interval '8 hours' then 'aging'
      else 'stale'
    end
  ) order by c.scope_key,c.position nulls last,c.product_key),'[]'::jsonb)
  into v_rows
  from public.triovist_market_eligible_positions_v1 c
  where v_scope='' or c.scope_key=v_scope;

  select to_jsonb(r) into v_last_run
  from (
    select id,source,status,scope_count,query_count,tracked_count,success_count,error_count,started_at,finished_at
    from public.triovist_market_position_watch_runs_v236352
    where status in ('complete','partial','failed')
    order by started_at desc
    limit 1
  ) r;

  return jsonb_build_object(
    'version','v23.6.352',
    'position_depth',120,
    'refresh_target_hours',3,
    'rows',v_rows,
    'last_run',v_last_run,
    'freshness_rules',jsonb_build_object('fresh_hours',4,'aging_hours',8)
  );
end;
$function$;
