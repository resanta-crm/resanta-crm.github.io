create schema if not exists triovist_listing_bot_private;
revoke all on schema triovist_listing_bot_private from public, anon, authenticated;
grant usage on schema triovist_listing_bot_private to authenticated;

create table triovist_listing_bot_private.events (
  id uuid primary key,
  owner_id uuid not null,
  scope_key text not null,
  kind text not null check (kind in ('hypothesis','edit','region')),
  detail jsonb not null,
  created_at timestamptz not null default now()
);
create index triovist_listing_bot_events_owner_scope
  on triovist_listing_bot_private.events (owner_id, scope_key, created_at desc);
alter table triovist_listing_bot_private.events enable row level security;
revoke all on triovist_listing_bot_private.events from public, anon, authenticated;

create or replace function triovist_listing_bot_private.run(p_action text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := auth.uid();
  scope_id text;
  search_text text;
  sku_code text;
  control_code text;
  event_id uuid;
  started timestamptz;
  event_data jsonb;
  result jsonb;
begin
  if actor is null or not exists (
    select 1 from public.users u
    where u.id=actor and lower(u.email)='payushin_ar@resanta.ru' and u.role='boss'
  ) then
    raise exception 'listing_bot_owner_only' using errcode='42501';
  end if;

  select s.scope_key,s.search_query into scope_id,search_text
  from public.triovist_market_scopes_v1 s
  where s.enabled and s.profile_key='convector'
    and exists(select 1 from public.triovist_market_own_positions_current_v1 p where p.scope_key=s.scope_key)
  order by s.scope_key limit 1;
  if scope_id is null then
    raise exception 'listing_bot_scope_missing' using errcode='22023';
  end if;

  if p_action in ('hypothesis','edit','region') then
    if jsonb_typeof(p_payload) is distinct from 'object' or length(p_payload::text)>5000 then
      raise exception 'listing_bot_invalid_event' using errcode='22023';
    end if;
    event_id := (p_payload->>'id')::uuid;
    sku_code := nullif(btrim(p_payload->>'sku'),'');
    if sku_code is not null and not exists(
      select 1 from public.triovist_market_own_positions_current_v1 p
      where p.scope_key=scope_id and p.sku=sku_code
    ) then
      raise exception 'listing_bot_unknown_sku' using errcode='22023';
    end if;

    if p_action='hypothesis' then
      if length(btrim(coalesce(p_payload->>'question',''))) not between 5 and 500
        or coalesce(p_payload->>'topic','') not in ('availability','delivery','content','movement','open') then
        raise exception 'listing_bot_invalid_hypothesis' using errcode='22023';
      end if;
      event_data := jsonb_build_object('sku',sku_code,'topic',p_payload->>'topic','question',btrim(p_payload->>'question'));
    elsif p_action='edit' then
      control_code := nullif(btrim(p_payload->>'control_sku'),'');
      started := (p_payload->>'observed_at')::timestamptz;
      if sku_code is null or control_code is null or sku_code=control_code or started is null
        or started>now() or started<now()-interval '45 days'
        or length(btrim(coalesce(p_payload->>'note',''))) not between 8 and 500
        or not exists(select 1 from public.triovist_market_own_positions_current_v1 p
          where p.scope_key=scope_id and p.sku=control_code) then
        raise exception 'listing_bot_invalid_edit' using errcode='22023';
      end if;
      event_data := jsonb_build_object('sku',sku_code,'control_sku',control_code,'observed_at',started,'note',btrim(p_payload->>'note'));
    else
      started := (p_payload->>'observed_at')::timestamptz;
      if sku_code is null or started is null or started>now() or started<now()-interval '45 days'
        or length(btrim(coalesce(p_payload->>'city',''))) not between 2 and 70
        or coalesce(p_payload->>'state','') not in ('top120','outside_top120')
        or coalesce(p_payload->>'stock','') not in ('available','unavailable','unknown')
        or (p_payload->>'state'='top120' and coalesce((p_payload->>'position')::int,0) not between 1 and 120)
        or (p_payload->>'delivery_days' is not null and (p_payload->>'delivery_days')::int not between 0 and 365)
        or length(btrim(coalesce(p_payload->>'note',''))) not between 5 and 500 then
        raise exception 'listing_bot_invalid_region' using errcode='22023';
      end if;
      event_data := jsonb_build_object('sku',sku_code,'observed_at',started,'city',btrim(p_payload->>'city'),
        'state',p_payload->>'state','position',case when p_payload->>'state'='top120' then (p_payload->>'position')::int end,
        'stock',p_payload->>'stock','delivery_days',(p_payload->>'delivery_days')::int,'note',btrim(p_payload->>'note'));
    end if;

    insert into triovist_listing_bot_private.events(id,owner_id,scope_key,kind,detail)
      values(event_id,actor,scope_id,p_action,event_data)
      on conflict (id) do nothing;
    if not exists(select 1 from triovist_listing_bot_private.events e
      where e.id=event_id and e.owner_id=actor and e.scope_key=scope_id and e.kind=p_action and e.detail=event_data) then
      raise exception 'listing_bot_event_conflict' using errcode='23505';
    end if;
  elsif p_action is distinct from 'read' then
    raise exception 'listing_bot_unknown_action' using errcode='22023';
  end if;

  with watch as materialized (
    select p.sku,p.product_name,p.product_url,p.position,p.listing_state,p.observed_at,p.current_price
    from public.triovist_market_own_positions_current_v1 p
    where p.scope_key=scope_id
    order by p.position nulls last,p.sku
    limit 100
  ), observations as materialized (
    select p.sku,p.observed_date as day,p.observed_at,p.position,p.listing_state as state,p.current_price as price,
      c.observed_at as card_at,c.in_stock,c.delivery_minsk_days as delivery
    from public.triovist_market_own_position_snapshots_v1 p
      join watch w using(sku)
      join public.triovist_market_runs_v1 r on r.id=p.run_id and r.status in ('complete','partial')
    left join lateral (
      select snap.observed_at,snap.in_stock,snap.delivery_minsk_days
      from public.triovist_21vek_shadow_snapshots snap
      where snap.sku=p.sku and snap.observed_at<=p.observed_at and snap.observed_at>=p.observed_at-interval '24 hours'
        and nullif(btrim(snap.error_text),'') is null
      order by snap.observed_at desc
      limit 1
    ) c on true
    where p.scope_key=scope_id and p.observed_date>=(now() at time zone 'Europe/Minsk')::date-59
      and (p.listing_state<>'outside_top120' or r.status='complete')
  ), last_competitor_capture as (
    select p.run_id,p.observed_at
    from public.triovist_market_products_current_v1 p
    where p.scope_key=scope_id and p.search_query=search_text and p.position between 1 and 120
    order by p.observed_at desc limit 1
  ), competitors as (
    select p.model,p.brand,p.product_url,p.position,p.current_price,p.observed_at
    from public.triovist_market_products_current_v1 p
    join last_competitor_capture c on c.run_id=p.run_id and c.observed_at=p.observed_at
    where p.scope_key=scope_id and p.search_query=search_text and p.position between 1 and 120
  ), journal as (
    select e.id,e.kind,e.detail,e.created_at
    from triovist_listing_bot_private.events e
    where e.owner_id=actor and e.scope_key=scope_id
    order by e.created_at desc,e.id desc limit 100
  )
  select jsonb_build_object(
    'scope',scope_id,'query',search_text,'cost_usd',0,
    'watch',coalesce((select jsonb_agg(w order by w.position nulls last,w.sku) from watch w),'[]'::jsonb),
    'observations',coalesce((select jsonb_agg(o order by o.sku,o.day) from observations o),'[]'::jsonb),
    'competitors',coalesce((select jsonb_agg(c order by c.position) from competitors c),'[]'::jsonb),
    'journal',coalesce((select jsonb_agg(e order by e.created_at desc,e.id) from journal e),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function triovist_listing_bot_private.run(text,jsonb) from public,anon,authenticated;
grant execute on function triovist_listing_bot_private.run(text,jsonb) to authenticated;

create or replace function public.triovist_listing_bot_v1(p_action text default 'read',p_payload jsonb default '{}'::jsonb)
returns jsonb
language sql
security invoker
set search_path=''
as $$ select triovist_listing_bot_private.run(p_action,p_payload) $$;
revoke all on function public.triovist_listing_bot_v1(text,jsonb) from public,anon,authenticated;
grant execute on function public.triovist_listing_bot_v1(text,jsonb) to authenticated;
