begin;
do $$
declare
  u public.users;
  month_start date;
  report jsonb;
  all_sales jsonb;
begin
  select * into strict u from public.users where lower(email)='payushin_ar@resanta.ru';
  perform set_config('request.jwt.claims',json_build_object('sub',u.id,'email',u.email,'role','authenticated')::text,true);
  all_sales:=public.markdown_sold_list_v1();
  if all_sales->>'total' is distinct from public.markdown_list_v1(p_filter=>'sold')->>'total' then
    raise exception 'SOLD_REGISTRY_TOTAL_CHANGED';
  end if;
  for month_start in
    select (value||'-01')::date from jsonb_array_elements_text(all_sales->'months') value
  loop
    report:=public.markdown_sold_list_v1(p_month=>month_start,p_limit=>1);
    if (report->>'total')::int is distinct from (
      select count(*)::int from public.markdown_items
      where status in ('sold','sale_pending')
        and (sold_at at time zone 'Europe/Minsk')::date>=month_start
        and (sold_at at time zone 'Europe/Minsk')::date<month_start+interval '1 month'
    ) or jsonb_array_length(report->'rows')<>1
      or left(report->'rows'->0->>'sale_day',7) is distinct from to_char(month_start,'YYYY-MM') then
      raise exception 'SOLD_MONTH_OR_PAGINATION: %',month_start;
    end if;
  end loop;
  report:=public.markdown_sold_list_v1(p_search=>'missing-fixture-'||gen_random_uuid(),p_month=>date '2026-11-01');
  if (report->>'total')::int<>0 then raise exception 'SEARCH_MUST_APPLY_INSIDE_MONTH'; end if;
  perform set_config('request.jwt.claims','{}',true);
  begin
    perform public.markdown_sold_list_v1();
    raise exception 'SOLD_LIST_WITHOUT_SESSION';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
