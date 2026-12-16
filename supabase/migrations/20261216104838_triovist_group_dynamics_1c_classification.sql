-- Sales stay under their resolved 1C group even after an SKU leaves the active price list.
CREATE OR REPLACE FUNCTION public.triovist_group_dynamics_v1(p_from_month date, p_to_month date, p_compare_from_month date, p_compare_to_month date, p_manager_email text DEFAULT NULL::text, p_level text DEFAULT 'group'::text, p_group text DEFAULT NULL::text, p_subgroup text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email',''));
  v_full boolean := false;
  v_allowed boolean := false;
  v_manager text := nullif(lower(trim(coalesce(p_manager_email,''))), '');
  v_from date := date_trunc('month',p_from_month)::date;
  v_to date := date_trunc('month',p_to_month)::date;
  v_cf date := date_trunc('month',p_compare_from_month)::date;
  v_ct date := date_trunc('month',p_compare_to_month)::date;
  v_level text := lower(coalesce(p_level,'group'));
  v_asof date;
  v_current_month date;
  v_projection boolean := false;
  v_factor numeric := 1;
  v_items jsonb := '[]'::jsonb;
  v_manager_totals jsonb := '[]'::jsonb;
  v_last_import jsonb := '{}'::jsonb;
  v_unmatched_skus integer := 0;
  v_unmatched_revenue numeric := 0;
begin
  if v_email='' then
    raise exception 'Требуется вход в CRM' using errcode='42501';
  end if;
  v_full := public.triovist_is_boss();
  v_allowed := v_full or public.triovist_is_member();
  if not v_allowed then
    raise exception 'Нет доступа к разделу Триовист' using errcode='42501';
  end if;

  if not v_full then
    v_manager := v_email;
  elsif v_manager is not null and not exists(
    select 1 from public.triovist_group_assignments a where a.active and lower(a.manager_email)=v_manager
  ) then
    raise exception 'Неизвестный менеджер Triovist' using errcode='22023';
  end if;

  if v_from is null or v_to is null or v_cf is null or v_ct is null then
    raise exception 'Не заданы периоды сравнения' using errcode='22007';
  end if;
  if v_from>v_to or v_cf>v_ct then
    raise exception 'Начало периода позже окончания' using errcode='22007';
  end if;
  if v_to>v_from+interval '59 months' or v_ct>v_cf+interval '59 months' then
    raise exception 'Период не может превышать 60 месяцев' using errcode='22023';
  end if;
  if v_level not in ('group','subgroup','sku') then
    raise exception 'Некорректный уровень детализации' using errcode='22023';
  end if;
  if v_level in ('subgroup','sku') and coalesce(trim(p_group),'')='' then
    raise exception 'Не выбрана группа' using errcode='22023';
  end if;
  if v_level='sku' and coalesce(trim(p_subgroup),'')='' then
    raise exception 'Не выбрана подгруппа' using errcode='22023';
  end if;

  select coalesce((s.source_message_at at time zone 'Europe/Minsk')::date,
                  (s.updated_at at time zone 'Europe/Minsk')::date,
                  timezone('Europe/Minsk',now())::date)
    into v_asof
  from public.crm_import_status s
  where s.source='triovist_sales'
  limit 1;
  v_asof := coalesce(v_asof, timezone('Europe/Minsk',now())::date);
  v_current_month := date_trunc('month',v_asof)::date;

  if v_current_month between v_from and v_to
     and v_to=v_current_month
     and extract(day from v_asof)>0 then
    v_projection := true;
    v_factor := extract(day from (v_current_month + interval '1 month - 1 day'))::numeric
                / extract(day from v_asof)::numeric;
  end if;

  with classified as (
    select
      c.month,c.qty,c.revenue,c.sku,
      coalesce(nullif(pl.product,''),nullif(c.product,''),c.sku) as product_name,
      coalesce(a.manager_email,'') as manager_email,
      coalesce(a.manager_name,'Не распределено') as manager_name,
      coalesce(nullif(c.assigned_group,''),'Не распределено') as group_name,
      case
        when pl.sku is null then coalesce(nullif(btrim(c.subgroup),''),'Прочее')
        when parent.sku is not null and nullif(parent.product,'') is not null then parent.product
        when public.triovist_norm(coalesce(c.subgroup,'')) not in (
               public.triovist_norm(coalesce(c.assigned_group,'')),
               public.triovist_norm(coalesce(c.category,''))
             ) and nullif(c.subgroup,'') is not null then c.subgroup
        else 'Прочее'
      end as subgroup_name,
      (pl.sku is not null) as catalog_match
    from public.triovist_sales_resolved_cache c
    left join public.triovist_group_assignments a
      on a.active and public.triovist_norm(a.group_name)=c.assigned_group_norm
    left join public.price_list pl on pl.sku=c.sku
    left join public.price_list parent on parent.sku=regexp_replace(c.sku,'/[^/]+$','')
    where (c.month between v_from and v_to or c.month between v_cf and v_ct)
      and (
        (v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager))
        or (not v_full and lower(coalesce(a.manager_email,''))=v_email)
      )
  ), scoped as (
    select *,
      case when month between v_from and v_to
             and v_projection and month=v_current_month then v_factor else 1::numeric end as pace_factor
    from classified
    where (v_level='group' or group_name=p_group)
      and (v_level<>'sku' or subgroup_name=p_subgroup)
  ), audit as (
    select count(distinct sku) filter(where not catalog_match) as unmatched_skus,
           round(coalesce(sum(revenue) filter(where not catalog_match and month between v_from and v_to),0),2) as unmatched_revenue
    from scoped
  )
  select coalesce(unmatched_skus,0),coalesce(unmatched_revenue,0)
    into v_unmatched_skus,v_unmatched_revenue
  from audit;

  if v_level='group' then
    with classified as (
      select
        c.month,c.qty,c.revenue,c.sku,
        coalesce(a.manager_email,'') as manager_email,
        coalesce(a.manager_name,'Не распределено') as manager_name,
        coalesce(nullif(c.assigned_group,''),'Не распределено') as group_name,
        (pl.sku is not null) as catalog_match
      from public.triovist_sales_resolved_cache c
      left join public.triovist_group_assignments a
        on a.active and public.triovist_norm(a.group_name)=c.assigned_group_norm
      left join public.price_list pl on pl.sku=c.sku
      where (c.month between v_from and v_to or c.month between v_cf and v_ct)
        and ((v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager))
          or (not v_full and lower(coalesce(a.manager_email,''))=v_email))
    ), agg as (
      select manager_email,manager_name,group_name,grouping(group_name)=1 as manager_total,
        round(coalesce(sum(revenue) filter(where month between v_from and v_to),0),2) current_revenue,
        round(coalesce(sum(revenue * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),2) basis_revenue,
        round(coalesce(sum(revenue) filter(where month between v_cf and v_ct),0),2) compare_revenue,
        round(coalesce(sum(qty) filter(where month between v_from and v_to),0),3) current_qty,
        round(coalesce(sum(qty * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),3) basis_qty,
        round(coalesce(sum(qty) filter(where month between v_cf and v_ct),0),3) compare_qty,
        count(distinct sku) filter(where month between v_from and v_to) sku_count,
        count(distinct sku) filter(where month between v_cf and v_ct) compare_sku_count,
        count(distinct sku) union_sku_count,
        count(distinct sku) filter(where not catalog_match and month between v_from and v_to) unmatched_skus
      from classified
      group by grouping sets ((manager_email,manager_name,group_name),(manager_email,manager_name))
      having bool_or(coalesce(revenue,0)<>0 or coalesce(qty,0)<>0)
    ), totals as (
      select * from agg where manager_total
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'manager_email',a.manager_email,'manager_name',a.manager_name,
      'group',a.group_name,'current_revenue',a.current_revenue,
      'basis_revenue',a.basis_revenue,'compare_revenue',a.compare_revenue,
      'delta_revenue',round(a.basis_revenue-a.compare_revenue,2),
      'growth_pct',case when a.compare_revenue=0 then null else round((a.basis_revenue/a.compare_revenue-1)*100,2) end,
      'current_qty',a.current_qty,'basis_qty',a.basis_qty,'compare_qty',a.compare_qty,
      'delta_qty',round(a.basis_qty-a.compare_qty,3),
      'qty_growth_pct',case when a.compare_qty=0 then null else round((a.basis_qty/a.compare_qty-1)*100,2) end,
      'share_pct',case when t.current_revenue=0 then 0 else round(a.current_revenue/t.current_revenue*100,2) end,
      'sku_count',a.sku_count,'compare_sku_count',a.compare_sku_count,'union_sku_count',a.union_sku_count,'unmatched_skus',a.unmatched_skus
    ) order by a.manager_name,a.current_revenue desc,a.group_name),'[]'::jsonb)
    , coalesce((select jsonb_agg(jsonb_build_object(
      'manager_email',manager_email,'manager_name',manager_name,
      'current_revenue',current_revenue,'basis_revenue',basis_revenue,'compare_revenue',compare_revenue,
      'sku_count',sku_count,'compare_sku_count',compare_sku_count,'union_sku_count',union_sku_count
    ) order by manager_name) from totals),'[]'::jsonb)
    into v_items,v_manager_totals
    from agg a join totals t using(manager_email,manager_name)
    where not a.manager_total;

  elsif v_level='subgroup' then
    with classified as (
      select
        c.month,c.qty,c.revenue,c.sku,
        coalesce(a.manager_email,'') manager_email,coalesce(a.manager_name,'Не распределено') manager_name,
        coalesce(nullif(c.assigned_group,''),'Не распределено') group_name,
        case
          when pl.sku is null then coalesce(nullif(btrim(c.subgroup),''),'Прочее')
          when parent.sku is not null and nullif(parent.product,'') is not null then parent.product
          when public.triovist_norm(coalesce(c.subgroup,'')) not in (public.triovist_norm(coalesce(c.assigned_group,'')),public.triovist_norm(coalesce(c.category,''))) and nullif(c.subgroup,'') is not null then c.subgroup
          else 'Прочее'
        end subgroup_name
      from public.triovist_sales_resolved_cache c
      left join public.triovist_group_assignments a on a.active and public.triovist_norm(a.group_name)=c.assigned_group_norm
      left join public.price_list pl on pl.sku=c.sku
      left join public.price_list parent on parent.sku=regexp_replace(c.sku,'/[^/]+$','')
      where (c.month between v_from and v_to or c.month between v_cf and v_ct)
        and ((v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager)) or (not v_full and lower(coalesce(a.manager_email,''))=v_email))
    ), agg as (
      select manager_email,manager_name,group_name,subgroup_name,
        round(coalesce(sum(revenue) filter(where month between v_from and v_to),0),2) current_revenue,
        round(coalesce(sum(revenue * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),2) basis_revenue,
        round(coalesce(sum(revenue) filter(where month between v_cf and v_ct),0),2) compare_revenue,
        round(coalesce(sum(qty) filter(where month between v_from and v_to),0),3) current_qty,
        round(coalesce(sum(qty * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),3) basis_qty,
        round(coalesce(sum(qty) filter(where month between v_cf and v_ct),0),3) compare_qty,
        count(distinct sku) filter(where month between v_from and v_to) sku_count,
        count(distinct sku) filter(where month between v_cf and v_ct) compare_sku_count,
        count(distinct sku) union_sku_count
      from classified
      where group_name=p_group
      group by manager_email,manager_name,group_name,subgroup_name
      having bool_or(coalesce(revenue,0)<>0 or coalesce(qty,0)<>0)
    ), totals as (
      select manager_email,group_name,sum(current_revenue) group_current_revenue from agg group by manager_email,group_name
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'manager_email',a.manager_email,'manager_name',a.manager_name,'group',a.group_name,'subgroup',a.subgroup_name,
      'current_revenue',a.current_revenue,'basis_revenue',a.basis_revenue,'compare_revenue',a.compare_revenue,
      'delta_revenue',round(a.basis_revenue-a.compare_revenue,2),
      'growth_pct',case when a.compare_revenue=0 then null else round((a.basis_revenue/a.compare_revenue-1)*100,2) end,
      'current_qty',a.current_qty,'basis_qty',a.basis_qty,'compare_qty',a.compare_qty,
      'delta_qty',round(a.basis_qty-a.compare_qty,3),
      'qty_growth_pct',case when a.compare_qty=0 then null else round((a.basis_qty/a.compare_qty-1)*100,2) end,
      'share_pct',case when t.group_current_revenue=0 then 0 else round(a.current_revenue/t.group_current_revenue*100,2) end,
      'sku_count',a.sku_count,'compare_sku_count',a.compare_sku_count,'union_sku_count',a.union_sku_count
    ) order by a.manager_name,a.current_revenue desc,a.subgroup_name),'[]'::jsonb)
    into v_items
    from agg a join totals t using(manager_email,group_name);

  else
    with classified as (
      select
        c.month,c.qty,c.revenue,c.sku,
        coalesce(nullif(pl.product,''),nullif(c.product,''),c.sku) product_name,
        coalesce(a.manager_email,'') manager_email,coalesce(a.manager_name,'Не распределено') manager_name,
        coalesce(nullif(c.assigned_group,''),'Не распределено') group_name,
        case
          when pl.sku is null then coalesce(nullif(btrim(c.subgroup),''),'Прочее')
          when parent.sku is not null and nullif(parent.product,'') is not null then parent.product
          when public.triovist_norm(coalesce(c.subgroup,'')) not in (public.triovist_norm(coalesce(c.assigned_group,'')),public.triovist_norm(coalesce(c.category,''))) and nullif(c.subgroup,'') is not null then c.subgroup
          else 'Прочее'
        end subgroup_name,
        (pl.sku is not null) catalog_match
      from public.triovist_sales_resolved_cache c
      left join public.triovist_group_assignments a on a.active and public.triovist_norm(a.group_name)=c.assigned_group_norm
      left join public.price_list pl on pl.sku=c.sku
      left join public.price_list parent on parent.sku=regexp_replace(c.sku,'/[^/]+$','')
      where (c.month between v_from and v_to or c.month between v_cf and v_ct)
        and ((v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager)) or (not v_full and lower(coalesce(a.manager_email,''))=v_email))
    ), agg as (
      select manager_email,manager_name,group_name,subgroup_name,sku,max(product_name) product_name,bool_or(catalog_match) catalog_match,
        round(coalesce(sum(revenue) filter(where month between v_from and v_to),0),2) current_revenue,
        round(coalesce(sum(revenue * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),2) basis_revenue,
        round(coalesce(sum(revenue) filter(where month between v_cf and v_ct),0),2) compare_revenue,
        round(coalesce(sum(qty) filter(where month between v_from and v_to),0),3) current_qty,
        round(coalesce(sum(qty * case when v_projection and month=v_current_month then v_factor else 1 end) filter(where month between v_from and v_to),0),3) basis_qty,
        round(coalesce(sum(qty) filter(where month between v_cf and v_ct),0),3) compare_qty,
        bool_or(month between v_from and v_to) sku_in_current,
        bool_or(month between v_cf and v_ct) sku_in_compare
      from classified
      where group_name=p_group and subgroup_name=p_subgroup
      group by manager_email,manager_name,group_name,subgroup_name,sku
      having bool_or(coalesce(revenue,0)<>0 or coalesce(qty,0)<>0)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'manager_email',manager_email,'manager_name',manager_name,'group',group_name,'subgroup',subgroup_name,
      'sku',sku,'product',product_name,'catalog_match',catalog_match,
      'sku_in_current',sku_in_current,'sku_in_compare',sku_in_compare,
      'current_revenue',current_revenue,'basis_revenue',basis_revenue,'compare_revenue',compare_revenue,
      'delta_revenue',round(basis_revenue-compare_revenue,2),
      'growth_pct',case when compare_revenue=0 then null else round((basis_revenue/compare_revenue-1)*100,2) end,
      'current_qty',current_qty,'basis_qty',basis_qty,'compare_qty',compare_qty,
      'delta_qty',round(basis_qty-compare_qty,3),
      'qty_growth_pct',case when compare_qty=0 then null else round((basis_qty/compare_qty-1)*100,2) end
    ) order by current_revenue desc,sku),'[]'::jsonb)
    into v_items
    from agg;
  end if;

  select coalesce((
    select jsonb_build_object('month',to_char(i.month,'YYYY-MM'),'source_file',i.source_file,'row_count',i.row_count,'qty',i.qty,'revenue',i.revenue,'imported_at',i.imported_at)
    from public.triovist_sales_imports i order by i.imported_at desc limit 1
  ),'{}'::jsonb) into v_last_import;

  return jsonb_build_object(
    'ok',true,'version','v23.6.120','level',v_level,
    'access',case when v_full then 'full' else v_email end,
    'manager_filter',v_manager,
    'period',jsonb_build_object('from',to_char(v_from,'YYYY-MM'),'to',to_char(v_to,'YYYY-MM')),
    'compare_period',jsonb_build_object('from',to_char(v_cf,'YYYY-MM'),'to',to_char(v_ct,'YYYY-MM')),
    'projection',jsonb_build_object('active',v_projection,'as_of',v_asof,'factor',round(v_factor,6),'mode',case when v_projection then 'pace' else 'actual' end),
    'classification',jsonb_build_object('source','price_list','unmatched_skus',v_unmatched_skus,'unmatched_revenue',round(v_unmatched_revenue,2)),
    'last_import',v_last_import,
    'manager_totals',v_manager_totals,
    'items',v_items
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.triovist_group_dynamics_export_v1(p_from_month date, p_to_month date, p_compare_from_month date, p_compare_to_month date, p_manager_email text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'auth', 'pg_catalog'
AS $function$
declare
  v_email text := lower(coalesce(auth.jwt()->>'email',''));
  v_full boolean := false;
  v_allowed boolean := false;
  v_manager text := nullif(lower(trim(coalesce(p_manager_email,''))), '');
  v_from date := date_trunc('month',p_from_month)::date;
  v_to date := date_trunc('month',p_to_month)::date;
  v_cf date := date_trunc('month',p_compare_from_month)::date;
  v_ct date := date_trunc('month',p_compare_to_month)::date;
  v_asof date;
  v_current_month date;
  v_projection boolean := false;
  v_factor numeric := 1;
  v_items jsonb := '[]'::jsonb;
begin
  if v_email='' then raise exception 'Требуется вход в CRM' using errcode='42501'; end if;
  v_full := public.triovist_is_boss();
  v_allowed := v_full or public.triovist_is_member();
  if not v_allowed then raise exception 'Нет доступа к разделу Триовист' using errcode='42501'; end if;

  if not v_full then
    v_manager := v_email;
  elsif v_manager is not null and not exists(
    select 1 from public.triovist_group_assignments a where a.active and lower(a.manager_email)=v_manager
  ) then
    raise exception 'Неизвестный менеджер Triovist' using errcode='22023';
  end if;

  if v_from is null or v_to is null or v_cf is null or v_ct is null or v_from>v_to or v_cf>v_ct then
    raise exception 'Некорректные периоды сравнения' using errcode='22007';
  end if;

  select coalesce((s.source_message_at at time zone 'Europe/Minsk')::date,
                  (s.updated_at at time zone 'Europe/Minsk')::date,
                  timezone('Europe/Minsk',now())::date)
    into v_asof
  from public.crm_import_status s
  where s.source='triovist_sales'
  limit 1;
  v_asof := coalesce(v_asof, timezone('Europe/Minsk',now())::date);
  v_current_month := date_trunc('month',v_asof)::date;
  if v_current_month between v_from and v_to and v_to=v_current_month and extract(day from v_asof)>0 then
    v_projection := true;
    v_factor := extract(day from (v_current_month + interval '1 month - 1 day'))::numeric
                / extract(day from v_asof)::numeric;
  end if;

  with base as (
    select
      c.sku,
      c.assigned_group,
      c.assigned_group_norm,
      max(c.product) as product_cache,
      max(c.subgroup) as subgroup_cache,
      max(c.category) as category_cache,
      -- Keep the original export inclusion rule when a missing-price SKU splits into several 1C subgroups.
      sum(sum(c.revenue)) over original_sku as original_revenue,
      sum(sum(c.qty)) over original_sku as original_qty,
      round(coalesce(sum(c.revenue) filter(where c.month between v_from and v_to),0),2) current_revenue,
      round(coalesce(sum(c.revenue * case when v_projection and c.month=v_current_month then v_factor else 1 end)
        filter(where c.month between v_from and v_to),0),2) basis_revenue,
      round(coalesce(sum(c.revenue) filter(where c.month between v_cf and v_ct),0),2) compare_revenue,
      round(coalesce(sum(c.qty) filter(where c.month between v_from and v_to),0),3) current_qty,
      round(coalesce(sum(c.qty * case when v_projection and c.month=v_current_month then v_factor else 1 end)
        filter(where c.month between v_from and v_to),0),3) basis_qty,
      round(coalesce(sum(c.qty) filter(where c.month between v_cf and v_ct),0),3) compare_qty
    from public.triovist_sales_resolved_cache c
    left join public.price_list exact on exact.sku=c.sku
    where (c.month between v_from and v_to or c.month between v_cf and v_ct)
    group by c.sku,c.assigned_group,c.assigned_group_norm,
      case when exact.sku is null then nullif(btrim(c.subgroup),'') end
    window original_sku as (partition by c.sku,c.assigned_group,c.assigned_group_norm)
  ), mapped as (
    select
      coalesce(a.manager_email,'') manager_email,
      coalesce(a.manager_name,'Не распределено') manager_name,
      coalesce(nullif(b.assigned_group,''),'Не распределено') group_name,
      case
        when pl.sku is null then coalesce(nullif(btrim(b.subgroup_cache),''),'Прочее')
        when parent.sku is not null and nullif(parent.product,'') is not null then parent.product
        when public.triovist_norm(coalesce(b.subgroup_cache,'')) not in (
          public.triovist_norm(coalesce(b.assigned_group,'')),
          public.triovist_norm(coalesce(b.category_cache,''))
        ) and nullif(b.subgroup_cache,'') is not null then b.subgroup_cache
        else 'Прочее'
      end subgroup_name,
      b.sku,
      coalesce(nullif(pl.product,''),nullif(b.product_cache,''),b.sku) product_name,
      (pl.sku is not null) catalog_match,
      b.current_revenue,b.basis_revenue,b.compare_revenue,
      b.current_qty,b.basis_qty,b.compare_qty
    from base b
    left join public.triovist_group_assignments a
      on a.active and public.triovist_norm(a.group_name)=b.assigned_group_norm
    left join public.price_list pl on pl.sku=b.sku
    left join public.price_list parent on parent.sku=regexp_replace(b.sku,'/[^/]+$','')
    where (coalesce(b.original_revenue,0)<>0 or coalesce(b.original_qty,0)<>0)
      and ((v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager))
        or (not v_full and lower(coalesce(a.manager_email,''))=v_email))
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'manager_email',manager_email,
    'manager_name',manager_name,
    'group',group_name,
    'subgroup',subgroup_name,
    'sku',sku,
    'product',product_name,
    'catalog_match',catalog_match,
    'current_revenue',current_revenue,
    'basis_revenue',basis_revenue,
    'compare_revenue',compare_revenue,
    'delta_revenue',round(basis_revenue-compare_revenue,2),
    'growth_pct',case when compare_revenue=0 then null else round((basis_revenue/compare_revenue-1)*100,2) end,
    'current_qty',current_qty,
    'basis_qty',basis_qty,
    'compare_qty',compare_qty,
    'delta_qty',round(basis_qty-compare_qty,3),
    'qty_growth_pct',case when compare_qty=0 then null else round((basis_qty/compare_qty-1)*100,2) end
  ) order by manager_name,group_name,subgroup_name,current_revenue desc,sku),'[]'::jsonb)
  into v_items from mapped;

  return jsonb_build_object(
    'ok',true,
    'version','v23.6.122',
    'period',jsonb_build_object('from',to_char(v_from,'YYYY-MM'),'to',to_char(v_to,'YYYY-MM')),
    'compare_period',jsonb_build_object('from',to_char(v_cf,'YYYY-MM'),'to',to_char(v_ct,'YYYY-MM')),
    'projection',jsonb_build_object('active',v_projection,'as_of',v_asof,'factor',round(v_factor,6)),
    'items',v_items
  );
end;
$function$;
