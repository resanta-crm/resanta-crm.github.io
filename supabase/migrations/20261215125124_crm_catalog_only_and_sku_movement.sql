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
      case when pl.sku is null then 'Не распределено'
           else coalesce(nullif(c.assigned_group,''),'Не распределено') end as group_name,
      case
        when pl.sku is null then 'Нет в прайс-листе'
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
        case when pl.sku is null then 'Не распределено'
             else coalesce(nullif(c.assigned_group,''),'Не распределено') end as group_name,
        (pl.sku is not null) as catalog_match
      from public.triovist_sales_resolved_cache c
      left join public.triovist_group_assignments a
        on a.active and public.triovist_norm(a.group_name)=c.assigned_group_norm
      left join public.price_list pl on pl.sku=c.sku
      where (c.month between v_from and v_to or c.month between v_cf and v_ct)
        and ((v_full and (v_manager is null or lower(coalesce(a.manager_email,''))=v_manager))
          or (not v_full and lower(coalesce(a.manager_email,''))=v_email))
    ), agg as (
      select manager_email,manager_name,group_name,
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
      group by manager_email,manager_name,group_name
      having bool_or(coalesce(revenue,0)<>0 or coalesce(qty,0)<>0)
    ), totals as (
      select manager_email, sum(current_revenue) manager_current_revenue from agg group by manager_email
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
      'share_pct',case when t.manager_current_revenue=0 then 0 else round(a.current_revenue/t.manager_current_revenue*100,2) end,
      'sku_count',a.sku_count,'compare_sku_count',a.compare_sku_count,'union_sku_count',a.union_sku_count,'unmatched_skus',a.unmatched_skus
    ) order by a.manager_name,a.current_revenue desc,a.group_name),'[]'::jsonb)
    into v_items
    from agg a join totals t using(manager_email);

  elsif v_level='subgroup' then
    with classified as (
      select
        c.month,c.qty,c.revenue,c.sku,
        coalesce(a.manager_email,'') manager_email,coalesce(a.manager_name,'Не распределено') manager_name,
        case when pl.sku is null then 'Не распределено' else coalesce(nullif(c.assigned_group,''),'Не распределено') end group_name,
        case
          when pl.sku is null then 'Нет в прайс-листе'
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
        case when pl.sku is null then 'Не распределено' else coalesce(nullif(c.assigned_group,''),'Не распределено') end group_name,
        case
          when pl.sku is null then 'Нет в прайс-листе'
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
    'items',v_items
  );
end;
$function$;

-- New imports already carry the workbook's own category and subgroup.
alter table public.price_list add column catalog_hierarchy_imported boolean not null default false;

create or replace function public.crm_sales_assortment_v1(
 p_search text,p_offset integer,p_category text,p_subgroup text
) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
 rights jsonb := public.crm_sales_price_permissions_v1();
 needle text := lower(replace(left(btrim(coalesce(p_search,'')),120),'ё','е'));
begin
 if not (rights->>'can_read')::boolean then
  raise exception 'Нет доступа к прайсу' using errcode='42501';
 end if;
 return (
  with root_groups(prefix,title) as (
   values ('72','Инструмент'),('75','Инструмент Ресанта'),('67','Климатическое оборудование'),
    ('76','Лампы'),('68','Насосы'),('77','Насосы Ресанта'),('74','Оборудование'),('900','Распродажа'),
    ('71','Расходные материалы'),('73','Ручной инструмент'),('70','Садовая техника'),('902','Сборный товар'),
    ('65','Сварочные аппараты'),('63','Стабилизаторы, ЛАТРы'),('64','ЭЛЕКТРОСТАНЦИИ'),
    ('61','ЭЛЕКТРОУСТАНОВОЧНЫЕ ИЗДЕЛИЯ')
  ), rows as materialized (
   select p.sku,p.product,p.uploaded_at,p.catalog_hierarchy_imported,p.category,p.subgroup,
      string_to_array(p.sku,'/') parts
   from public.price_list p
   where nullif(btrim(p.sku),'') is not null
  ), parent_skus as (
   select distinct array_to_string(r.parts[1:n],'/') sku
   from rows r cross join lateral generate_series(2, cardinality(r.parts)-1) n
  ), catalog as materialized (
   select p.sku,p.product,
     coalesce(case when not p.catalog_hierarchy_imported then root.title end,nullif(btrim(p.category),''),'Без группы') category,
     coalesce(case when not p.catalog_hierarchy_imported then nullif(btrim(parent.product),'') end,nullif(btrim(p.subgroup),''),'Без подгруппы') subgroup
   from rows p
   left join root_groups root on root.prefix=p.parts[1]
   left join public.price_list parent on parent.sku=array_to_string(p.parts[1:2],'/') and parent.sku<>p.sku
   left join parent_skus ps on ps.sku=p.sku
   where ps.sku is null
  ), filtered as (
   select * from catalog where (p_category is null or category=p_category) and (p_subgroup is null or subgroup=p_subgroup)
    and (needle='' or strpos(replace(lower(concat_ws(' ',sku,product,category,subgroup)),'ё','е'),needle)>0)
  ), page as (
   select * from filtered order by category,subgroup,sku limit 50 offset greatest(coalesce(p_offset,0),0)
  ), subgroups as (
   select category,subgroup,count(*) count from catalog group by category,subgroup
  ), groups as (
   select category,sum(count) count,
    jsonb_agg(jsonb_build_object('name',subgroup,'count',count) order by subgroup) subgroups
   from subgroups group by category
  )
  select jsonb_build_object(
   'rows',coalesce((select jsonb_agg(page order by category,subgroup,sku) from page),'[]'::jsonb),
   'groups',coalesce((select jsonb_agg(groups order by category) from groups),'[]'::jsonb),
   'filtered_count',(select count(*) from filtered),
   'total',(select count(*) from catalog),
   'uploaded_at',(select max(uploaded_at) from rows),
   'can_upload',rights->'can_upload'
  )
 );
end
$$;
revoke all on function public.crm_sales_assortment_v1(text,integer,text,text) from public,anon;
grant execute on function public.crm_sales_assortment_v1(text,integer,text,text) to authenticated;

create or replace function public.crm_sales_price_page_v1(p_search text default '',p_offset integer default 0)
returns jsonb language sql stable set search_path='' as $$
 select public.crm_sales_assortment_v1(p_search,p_offset,null,null)
$$;

create or replace function public.crm_sales_price_replace_v1(p_rows jsonb,p_expected_uploaded_at timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 expected_count integer;
 valid_count integer;
 unique_count integer;
 updated_at timestamptz;
begin
 if not (public.crm_sales_price_permissions_v1()->>'can_upload')::boolean then
  raise exception 'Обновление прайса доступно руководителю' using errcode='42501';
 end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then
  raise exception 'Передайте позиции прайса' using errcode='22023';
 end if;
 expected_count := jsonb_array_length(p_rows);
 if expected_count=0 or expected_count>50000 then
  raise exception 'Недопустимое количество позиций прайса' using errcode='22023';
 end if;
 select count(*),count(distinct btrim(sku)) into valid_count,unique_count
 from jsonb_to_recordset(p_rows) as row(sku text,product text,category text,subgroup text,is_promo boolean)
 where btrim(sku) ~ '^[0-9]{1,6}(/[0-9]{1,8}){1,5}$' and nullif(btrim(product),'') is not null;
 if valid_count<>expected_count or unique_count<>expected_count then
  raise exception 'В файле есть пустые, повторяющиеся или неверные артикулы' using errcode='22023';
 end if;

 lock table public.price_list in share row exclusive mode;
 if (select max(uploaded_at) from public.price_list) is distinct from p_expected_uploaded_at then
  raise exception 'Прайс уже обновился. Откройте актуальную версию и повторите загрузку.' using errcode='40001';
 end if;
 updated_at := clock_timestamp();
 insert into public.price_list(sku,product,category,subgroup,is_promo,uploaded_at,catalog_hierarchy_imported)
 select btrim(sku),btrim(product),nullif(btrim(category),''),nullif(btrim(subgroup),''),coalesce(is_promo,false),updated_at,true
 from jsonb_to_recordset(p_rows) as row(sku text,product text,category text,subgroup text,is_promo boolean)
 on conflict (sku) do update set product=excluded.product,category=excluded.category,subgroup=excluded.subgroup,
   is_promo=excluded.is_promo,uploaded_at=excluded.uploaded_at,catalog_hierarchy_imported=true;
 delete from public.price_list where uploaded_at is distinct from updated_at;
 return jsonb_build_object('total',expected_count,'uploaded_at',updated_at);
end
$$;

revoke all on function public.crm_sales_price_replace_v1(jsonb,timestamptz) from public, anon;
grant execute on function public.crm_sales_price_replace_v1(jsonb,timestamptz) to authenticated;
