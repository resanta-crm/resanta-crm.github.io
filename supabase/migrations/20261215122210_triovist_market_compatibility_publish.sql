create or replace function public.triovist_market_publish_compatibility_v1(
 p_scope text,p_computed_at timestamptz,p_analyses jsonb,p_gaps jsonb
) returns jsonb language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from public.triovist_market_scopes_v1 where scope_key=p_scope and enabled)
  or p_computed_at is null
  or jsonb_typeof(p_analyses) is distinct from 'array'
  or jsonb_typeof(p_gaps) is distinct from 'array' then
  raise exception 'Invalid competitor scope or comparison payload' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('triovist.market.compatibility:'||p_scope,0));
 if exists(select 1 from public.triovist_market_analysis_current_v1 where scope_key=p_scope and computed_at>p_computed_at)
  or exists(select 1 from public.triovist_market_gaps_current_v1 where scope_key=p_scope and computed_at>p_computed_at) then
  return jsonb_build_object('published',false,'reason','newer_comparison_exists');
 end if;
 if exists(
  select 1 from (
   select item from jsonb_array_elements(p_analyses) item
   union all select item from jsonb_array_elements(p_gaps) item
  ) entries
  where item->>'scope_key' is distinct from p_scope
   or (item->>'computed_at')::timestamptz is distinct from p_computed_at
   or not exists(select 1 from public.triovist_market_products_current_v1 products
    where products.scope_key=p_scope and products.product_key=item->>'product_key')
 ) then
  raise exception 'Competitor data changed during the comparison' using errcode='40001';
 end if;
 delete from public.triovist_market_analysis_current_v1 where scope_key=p_scope;
 delete from public.triovist_market_gaps_current_v1 where scope_key=p_scope;
 insert into public.triovist_market_analysis_current_v1
  select * from jsonb_populate_recordset(null::public.triovist_market_analysis_current_v1,p_analyses);
 insert into public.triovist_market_gaps_current_v1
  select * from jsonb_populate_recordset(null::public.triovist_market_gaps_current_v1,p_gaps);
 return jsonb_build_object('published',true,'analyses',jsonb_array_length(p_analyses),'gaps',jsonb_array_length(p_gaps));
end
$$;

revoke all on function public.triovist_market_publish_compatibility_v1(text,timestamptz,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.triovist_market_publish_compatibility_v1(text,timestamptz,jsonb,jsonb) to service_role;
