begin;
do $$
declare
 director_id uuid; manager_id uuid; comparison_month date;
 old_dashboard jsonb; current_dashboard jsonb; original_plan numeric; original_fact numeric;
begin
 select u.id into strict director_id from public.users u where lower(u.email)='payushin_ar@resanta.ru' and u.role='boss';
 select u.id into strict manager_id from public.users u where u.name='Руднев' and u.role='manager' and u.region='Витебск';
 select max(month) into comparison_month from public.purchase_history
  where month<date_trunc('month',timezone('Europe/Minsk',now()))::date;
 perform set_config('request.jwt.claims',json_build_object('sub',director_id,'role','authenticated','email','payushin_ar@resanta.ru')::text,true);
 old_dashboard:=public.crm_manager_kpi360_dashboard_v2(to_char(comparison_month,'YYYY-MM'));
 current_dashboard:=public.crm_sales_period_kpis_v1(array[comparison_month,comparison_month],null);
 if (current_dashboard->>'akb')::int is distinct from (old_dashboard->'summary'->>'akb')::int
  or (current_dashboard->>'month_count')::int is distinct from 1 then raise exception 'SALES_KPI_CLIENTS_CHANGED';end if;
 select sum((s->>'shipment_plan')::numeric),sum(coalesce((s->>'shipment')::numeric,0)) into original_plan,original_fact
 from jsonb_array_elements(old_dashboard->'sales') s
 where s->>'manager_name' in ('Ачинович','Руднев','Шкуран')
 having count(*)=3 and bool_and(coalesce((s->>'shipment_plan')::numeric,0)>0);
 if (current_dashboard->'plan'->>'total')::numeric is distinct from coalesce(original_plan,0)
  or (current_dashboard->'plan'->>'actual')::numeric is distinct from coalesce(original_fact,0)
  then raise exception 'SALES_KPI_PLAN_CHANGED';end if;
 perform set_config('request.jwt.claims',json_build_object('sub',manager_id,'role','authenticated')::text,true);
 old_dashboard:=public.crm_manager_kpi360_dashboard_v2(to_char(comparison_month,'YYYY-MM'));
 current_dashboard:=public.crm_sales_period_kpis_v1(array[comparison_month],'Шкуран');
 if (current_dashboard->>'akb')::int is distinct from (old_dashboard->'summary'->>'akb')::int
  then raise exception 'SALES_KPI_MANAGER_SCOPE';end if;
end $$;
rollback;
