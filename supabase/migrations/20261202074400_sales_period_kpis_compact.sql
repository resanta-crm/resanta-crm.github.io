-- Same KPI plan and account scope, with only the selected-month client count.
create function public.crm_sales_period_kpis_v1(p_months date[],p_manager text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 actor public.users; months date[]; last_month date; scope_summary jsonb; latest text;
 selected_manager text:=nullif(public.crm_v2263_norm(coalesce(p_manager,'')),'');
 manager_names text[]; result jsonb;
begin
 if coalesce(cardinality(p_months),0) not between 1 and 36 or exists(
  select 1 from unnest(p_months) m where m is null or extract(day from m)<>1 or m>timezone('Europe/Minsk',now())::date)
 then raise exception 'SALES_KPI_PERIOD' using errcode='22023';end if;
 select array_agg(distinct m order by m),max(m) into months,last_month from unnest(p_months) m;
 scope_summary:=public.crm_control_sales_summary_v1(to_char(last_month,'YYYY-MM'));
 latest:=scope_summary->>'latest_sales_month';
 select * into actor from public.users where id=auth.uid();
 if actor.role='manager' then selected_manager:=public.crm_v2263_norm(actor.name);end if;
 manager_names:=case when selected_manager is null then array['ачинович','руднев','шкуран']
   when selected_manager in ('ачинович','руднев','шкуран') then array[selected_manager] end;
 if manager_names is null then raise exception 'SALES_KPI_MANAGER' using errcode='22023';end if;

 with summaries as materialized (
  select m,to_char(m,'YYYY-MM') label,
   case when m=last_month then scope_summary else public.crm_control_sales_summary_v1(to_char(m,'YYYY-MM')) end value
  from unnest(months) m where to_char(m,'YYYY-MM')<=latest
 ), plans as (
  select s.label, sum((r.item->>'shipment_plan')::numeric) target,sum(coalesce((r.item->>'shipment')::numeric,0)) actual
  from summaries s cross join lateral jsonb_array_elements(s.value->'sales') r(item)
  where public.crm_v2263_norm(r.item->>'manager_name')=any(manager_names)
  group by s.label having count(distinct public.crm_v2263_norm(r.item->>'manager_name'))=cardinality(manager_names)
   and bool_and(coalesce((r.item->>'shipment_plan')::numeric,0)>0)
 ), client_names as (
  select public.crm_client_key(c.name) key,c.id,c.manager_name from public.clients c
   where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  union all
  select public.crm_client_key(a.alias_name),c.id,c.manager_name
  from public.client_aliases a join public.clients c on c.id=a.client_id
   where not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
 ), name_map as materialized (
  select key,min(id::text)::uuid id,min(manager_name) manager_name
  from client_names where key<>'' group by key having count(distinct id)=1
 ), customers as (
  select count(distinct case when coalesce(c.id,a.id) is not null then 'id:'||coalesce(c.id,a.id)::text
                       else 'name:'||public.crm_client_key(h.client_name) end) active_count
  from public.purchase_history h
  left join public.clients c on c.id=h.client_id and not coalesce(c.is_archived,false) and not coalesce(c.to_delete,false)
  left join name_map a on c.id is null and a.key=public.crm_client_key(h.client_name)
  where h.month=any(months) and (h.revenue>0 or h.qty>0)
   and public.crm_client_key(h.client_name)<>public.crm_client_key('Итого')
   and public.crm_v2263_norm(coalesce(c.manager_name,a.manager_name,nullif(btrim(h.manager_name),'')))=any(manager_names)
 )
 select jsonb_build_object('version','sales.period.kpis.1','month_count',cardinality(months),
  'akb',case when last_month is not null and to_char(last_month,'YYYY-MM')<=latest then customers.active_count end,
  'plan',jsonb_build_object(
   'months',coalesce((select jsonb_agg(label order by label) from plans),'[]'::jsonb),
   'total',coalesce((select sum(target) from plans),0),'actual',coalesce((select sum(actual) from plans),0)))
 into result from customers;
 return result;
end $$;
revoke all on function public.crm_sales_period_kpis_v1(date[],text) from public,anon;
grant execute on function public.crm_sales_period_kpis_v1(date[],text) to authenticated;
