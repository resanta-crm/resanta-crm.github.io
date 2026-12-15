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
    from public.triovist_market_analysis_current_v1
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
    from public.triovist_market_products_current_v1 p
    left join primary_cmp c using(scope_key,product_key)
    left join public.triovist_market_gaps_current_v1 g using(scope_key,product_key)
    where p_scope is null or p.scope_key=p_scope
  ),
  counts as (
    select scope_key,
           count(*) filter (where analysis_state='analog_found') as analog_found,
           count(*) filter (where analysis_state='conditional_alternative') as conditional_alternatives,
           count(*) filter (where analysis_state='insufficient_data') as insufficient_data,
           count(*) filter (where analysis_state='confirmed_gap') as confirmed_gaps
    from states group by scope_key
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'scope_key',scope_key,
           'analog_found',analog_found,
           'conditional_alternatives',conditional_alternatives,
           'insufficient_data',insufficient_data,
           'confirmed_gaps',confirmed_gaps
         ) order by scope_key),'[]'::jsonb)
  into v_scopes
  from counts;

  with primary_cmp as (
    select scope_key,product_key,our_sku,data_incomplete,analog_grade
    from public.triovist_market_analysis_current_v1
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
    from public.triovist_market_products_current_v1 p
    left join primary_cmp c using(scope_key,product_key)
    left join public.triovist_market_gaps_current_v1 g using(scope_key,product_key)
    where p_scope is null or p.scope_key=p_scope
  )
  select jsonb_build_object(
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
