-- Explicit view-only access to the cashless registry for Krishtal.
create or replace function public.payment_registry_can_view()
returns boolean language sql stable security definer set search_path = public, auth as $$
  select public.payment_actor_role() in ('office_manager','payment_executor')
    or public.payment_actor_email() in (
      'payushin_ar@resanta.ru', 'sidarovich_kn@resanta.ru', 'nesterov_py@resanta.ru'
    )
    or (auth.uid()='9076ccde-a8cc-47e3-b71e-c31170b693ff'::uuid
        and public.payment_actor_email()='krishtal_na@resanta.ru'
        and public.payment_actor_role()='manager');
$$;

-- A single consistent read; reuse existing authorization and carryover semantics.
-- Crucially, a null status on the first load means the approved queue for the executor.
create function public.payment_registry_bootstrap_v1(
  p_month date, p_status text default null, p_search text default '', p_expense_type text default null
) returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  access_data jsonb;
  chosen_status text;
begin
  if auth.uid() is null then raise exception 'Нет доступа' using errcode='42501'; end if;
  access_data:=public.payment_registry_context_v1();
  if not coalesce((access_data->>'can_view')::boolean,false) then
    return jsonb_build_object('context',access_data);
  end if;
  chosen_status:=coalesce(p_status,case when coalesce((access_data->>'can_pay')::boolean,false) then 'approved' else '' end);
  return jsonb_build_object(
    'context',access_data,'status',chosen_status,
    'dashboard',public.payment_registry_dashboard_v2(p_month,p_expense_type),
    'list',public.payment_registry_list_v2(p_month,nullif(chosen_status,''),p_search,p_expense_type,500,0)
  );
end;
$$;
revoke all on function public.payment_registry_bootstrap_v1(date,text,text,text) from public,anon;
grant execute on function public.payment_registry_bootstrap_v1(date,text,text,text) to authenticated;
