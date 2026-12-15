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
    ('76','Лампы'),('68','Насосы'),('77','Насосы Ресанта'),('74','Оборудование'),('901','Прочее'),('900','Распродажа'),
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
     coalesce(nullif(concat_ws(' → ', hierarchy.path,
        case when
          (p.catalog_hierarchy_imported or
           (p.parts[1]<>'901' and hierarchy.path is null and (root.title is null or root.title=p.category))) and
          nullif(btrim(p.subgroup),'') is distinct from hierarchy.last_title
        then nullif(btrim(p.subgroup),'') end),''),'Без подгруппы') subgroup
   from rows p
   left join root_groups root on root.prefix=p.parts[1]
   left join lateral (
     select string_agg(label.title,' → ' order by depth) path,
       (array_agg(label.title order by depth desc))[1] last_title
     from generate_series(2,cardinality(p.parts)-1) depth
     left join public.price_list parent on parent.sku=array_to_string(p.parts[1:depth],'/')
     left join public.price_list regular_parent
       on p.parts[1]='900' and regular_parent.sku=array_to_string(p.parts[2:depth],'/')
     left join root_groups regular_root
       on p.parts[1]='900' and depth=2 and regular_root.prefix=p.parts[2]
     cross join lateral (select coalesce(nullif(btrim(parent.product),''),
       nullif(btrim(regular_parent.product),''),regular_root.title) title) label
     where label.title is not null
   ) hierarchy on true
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
