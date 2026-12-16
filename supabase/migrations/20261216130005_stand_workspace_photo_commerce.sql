-- Manual photo evidence is scoped to the exact recognition and outline.
CREATE TABLE crm_private.stand_photo_sku_checks_v3 (
 recognition_id uuid NOT NULL REFERENCES crm_private.stand_archive_photo_jobs_v1(id) ON DELETE CASCADE,
 slot text NOT NULL,
 product_id text,
 outline jsonb,
 sku text NOT NULL,
 changed_by uuid NOT NULL,
 changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(recognition_id,slot)
);
CREATE UNIQUE INDEX stand_photo_checks_manual_sku_v3
 ON crm_private.stand_photo_sku_checks_v3(recognition_id,sku) WHERE product_id IS NULL;
ALTER TABLE crm_private.stand_photo_sku_checks_v3 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_private.stand_photo_sku_checks_v3 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.crm_stand_photo_matches_v3(p_job uuid,p_report jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT private.crm_stand_photo_catalog_v2(p_report)||coalesce((
  SELECT jsonb_object_agg(
   CASE WHEN EXISTS(SELECT 1 FROM jsonb_array_elements(p_report->'products') p
                    WHERE p->>'id'=m.product_id AND p->'outline'=m.outline)
    THEN m.product_id ELSE m.slot END,
   jsonb_build_object('sku',c.sku,'product',c.product,
    'brand',private.crm_stand_catalog_brand_v2(c.product),'evidence','manual','slot',m.slot)
  )
  FROM crm_private.stand_photo_sku_checks_v3 m
  CROSS JOIN LATERAL (
   SELECT btrim(p.sku) sku,p.product FROM public.price_list p
   WHERE upper(btrim(p.sku))=m.sku ORDER BY p.product NULLS LAST LIMIT 1
  ) c
  WHERE m.recognition_id=p_job
 ),'{}'::jsonb)
$$;

CREATE FUNCTION private.crm_stand_photo_sku_save_v3(
 p_placement_id uuid,p_photo_path text,p_product_id text,p_slot text,p_sku text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 p public.stand_placements_v236346%rowtype;
 job crm_private.stand_archive_photo_jobs_v1%rowtype;
 item jsonb; key text; code text:=nullif(upper(btrim(p_sku)),''); before_value jsonb; after_value jsonb;
BEGIN
 p:=private.crm_stands_v3_check(p_placement_id,false);
 IF p.status NOT IN ('active','legacy_unreconciled') THEN
  RAISE EXCEPTION 'Стенд больше не активен.' USING ERRCODE='22023';
 END IF;
 IF p_photo_path IS NULL OR p_photo_path IS DISTINCT FROM (
  SELECT x.photo_path FROM private.crm_stand_visit_context_v1(p.id,timezone('Europe/Minsk',now())::date) x
 ) THEN
  RAISE EXCEPTION 'Фото обновилось. Откройте карточку стенда заново.' USING ERRCODE='22023';
 END IF;
 SELECT * INTO job FROM crm_private.stand_archive_photo_jobs_v1
  WHERE placement_id=p.id AND photo_path=p_photo_path AND revision='branded-shelf-20261130' FOR UPDATE;
 IF job.status IS DISTINCT FROM 'completed' THEN
  RAISE EXCEPTION 'Дождитесь распознавания фото.' USING ERRCODE='22023';
 END IF;
 IF p_product_id IS NOT NULL THEN
  SELECT x INTO item FROM jsonb_array_elements(job.report->'products') x WHERE x->>'id'=p_product_id;
  IF item IS NULL THEN RAISE EXCEPTION 'Метка больше недоступна на этом фото.' USING ERRCODE='22023'; END IF;
  key:='manual:'||p_product_id||':'||md5((item->'outline')::text);
 ELSIF p_slot IS NOT NULL THEN
  key:=p_slot;
  SELECT to_jsonb(m) INTO before_value FROM crm_private.stand_photo_sku_checks_v3 m
  WHERE m.recognition_id=job.id AND m.slot=key;
  IF before_value IS NULL THEN RAISE EXCEPTION 'Ручная запись не найдена.' USING ERRCODE='22023'; END IF;
 ELSE
  IF code IS NOT NULL THEN
   SELECT m.slot INTO key FROM crm_private.stand_photo_sku_checks_v3 m
   WHERE m.recognition_id=job.id AND m.product_id IS NULL AND m.sku=code;
   key:=coalesce(key,'manual:'||gen_random_uuid()::text);
  END IF;
 END IF;
 IF key IS NULL OR (code IS NOT NULL AND NOT EXISTS (
   SELECT 1 FROM public.price_list c WHERE upper(btrim(c.sku))=code
 )) THEN
  RAISE EXCEPTION 'Введите точный артикул из номенклатуры.' USING ERRCODE='22023';
 END IF;
 SELECT to_jsonb(m) INTO before_value FROM crm_private.stand_photo_sku_checks_v3 m
 WHERE m.recognition_id=job.id AND m.slot=key;
 IF code IS NOT NULL AND p_product_id IS NULL AND before_value->>'product_id' IS NULL AND EXISTS (
  SELECT 1 FROM crm_private.stand_photo_sku_checks_v3 m
  WHERE m.recognition_id=job.id AND m.product_id IS NULL AND m.sku=code AND m.slot<>key
 ) THEN
  RAISE EXCEPTION 'Этот артикул уже внесён вручную.' USING ERRCODE='22023';
 END IF;
 IF code IS NULL THEN
  DELETE FROM crm_private.stand_photo_sku_checks_v3 WHERE recognition_id=job.id AND slot=key;
 ELSE
  INSERT INTO crm_private.stand_photo_sku_checks_v3 AS saved(recognition_id,slot,product_id,outline,sku,changed_by)
  VALUES(job.id,key,p_product_id,item->'outline',code,(SELECT auth.uid()))
  ON CONFLICT(recognition_id,slot) DO UPDATE SET sku=EXCLUDED.sku,changed_by=EXCLUDED.changed_by,changed_at=now()
  WHERE saved.sku IS DISTINCT FROM EXCLUDED.sku;
  SELECT to_jsonb(m) INTO after_value FROM crm_private.stand_photo_sku_checks_v3 m
  WHERE m.recognition_id=job.id AND m.slot=key;
 END IF;
 IF before_value IS DISTINCT FROM after_value THEN
  INSERT INTO public.stand_360_edit_audit_v3(placement_id,action,before_value,after_value,changed_by)
  VALUES(p.id,'photo_sku_checked',before_value,after_value,(SELECT auth.uid()));
 END IF;
 RETURN jsonb_build_object('ok',true,'matches',private.crm_stand_photo_matches_v3(job.id,job.report));
END $$;

CREATE FUNCTION public.crm_stand_photo_sku_save_v3(
 p_placement_id uuid,p_photo_path text,p_product_id text DEFAULT NULL,p_slot text DEFAULT NULL,p_sku text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.crm_stand_photo_sku_save_v3(p_placement_id,p_photo_path,p_product_id,p_slot,p_sku)
$$;
REVOKE ALL ON FUNCTION private.crm_stand_photo_matches_v3(uuid,jsonb),
 private.crm_stand_photo_sku_save_v3(uuid,text,text,text,text),public.crm_stand_photo_sku_save_v3(uuid,text,text,text,text)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_stand_photo_sku_save_v3(uuid,text,text,text,text),
 public.crm_stand_photo_sku_save_v3(uuid,text,text,text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_stands_360_skus_v3(p_placement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $fast_sku$
DECLARE p public.stand_placements_v236346%rowtype;legal_id uuid;bound_point uuid;
 result jsonb;expected_total int; selected_total int; unresolved int;
 ship6 numeric;shipprev numeric;all6 numeric;clientrows int;period record; brand_skus jsonb; photo_matches jsonb; unique_total int;
BEGIN
 p:=private.crm_stands_v3_check(p_placement_id,false);
 SELECT * INTO period FROM private.crm_stand_1c_period_v1();
 SELECT coalesce(lb.legal_client_id,p.client_id),lb.physical_point_id INTO legal_id,bound_point
 FROM public.stand_360_legal_bindings_v3 lb WHERE lb.placement_id=p.id;
 legal_id:=coalesce(legal_id,p.client_id);
 SELECT private.crm_stand_photo_matches_v3(j.id,j.report) INTO photo_matches
 FROM private.crm_stand_visit_context_v1(p.id,timezone('Europe/Minsk',now())::date) ctx
 JOIN crm_private.stand_archive_photo_jobs_v1 j ON j.placement_id=p.id AND j.photo_path=ctx.photo_path
 WHERE j.revision='branded-shelf-20261130' AND j.status='completed';
 WITH
 catalog AS MATERIALIZED (
  SELECT upper(btrim(sku)) AS code,max(btrim(sku)) AS sku FROM public.price_list
  WHERE nullif(btrim(sku),'') IS NOT NULL GROUP BY upper(btrim(sku))
 ),
 raw AS MATERIALIZED (
  SELECT i.sku raw_sku,i.product_name,
    greatest(1,coalesce((regexp_match(i.sku,'([0-9]+)[[:space:]]*скю','i'))[1]::int,1)) AS expected,
    (SELECT array_agg(DISTINCT m.catalog_sku ORDER BY m.catalog_sku) FROM public.stand_360_multi_sku_v3 m
       WHERE m.placement_id=i.placement_id AND m.raw_sku=i.sku) AS multi_skus,
    l.catalog_sku AS legacy_sku,cat.sku AS exact_sku
  FROM public.stand_placement_items_v236346 i
  LEFT JOIN public.stand_360_sku_links_v2 l ON l.placement_id=i.placement_id AND l.raw_sku=i.sku
  LEFT JOIN catalog cat ON cat.code=upper(btrim(i.sku))
  WHERE i.placement_id=p.id
 ),
 expanded AS MATERIALIZED (
  SELECT raw.*,
   CASE WHEN multi_skus IS NOT NULL THEN multi_skus
    WHEN legacy_sku IS NOT NULL THEN ARRAY[legacy_sku]
    WHEN exact_sku IS NOT NULL THEN ARRAY[exact_sku]
    ELSE ARRAY[]::text[] END AS effective_skus,
   CASE WHEN multi_skus IS NOT NULL THEN cardinality(multi_skus)
    WHEN legacy_sku IS NOT NULL OR exact_sku IS NOT NULL THEN 1 ELSE 0 END AS chosen
  FROM raw
 ),
 photo_only AS (
  SELECT DISTINCT ON (upper(btrim(m.value->>'sku'))) m.value->>'sku' AS raw_sku,m.value->>'product' AS product_name
  FROM jsonb_each(coalesce(photo_matches,'{}'::jsonb)) m
  WHERE NOT EXISTS(
   SELECT 1 FROM expanded e CROSS JOIN LATERAL unnest(e.effective_skus) s
   WHERE upper(btrim(s))=upper(btrim(m.value->>'sku'))
  )
  ORDER BY upper(btrim(m.value->>'sku')),m.key
 ),
 assortment AS (
  SELECT expanded.*,false AS from_photo FROM expanded
  UNION ALL
  SELECT raw_sku,product_name,1,NULL::text[],NULL::text,raw_sku,ARRAY[raw_sku],1,true FROM photo_only
 ),
 raw_detail AS (
  SELECT assortment.*,
   CASE WHEN chosen=0 THEN 'unresolved' WHEN chosen<expected THEN 'partial'
        WHEN multi_skus IS NOT NULL THEN 'verified_multi' ELSE 'exact_or_verified' END AS sku_state,
   fact.revenue AS ship_6m,fact.units AS ship_units_6m,fact.ship_rows_6m,fact.last_ship_month
  FROM assortment
  LEFT JOIN LATERAL (
   SELECT coalesce(sum(h.revenue),0) AS revenue,coalesce(sum(h.qty),0) AS units,
    count(*) AS ship_rows_6m,max(h.month) AS last_ship_month
   FROM public.purchase_history h
   WHERE h.client_id=legal_id AND h.month BETWEEN period.sales_from AND period.sales_to
    AND upper(btrim(h.sku))=ANY(SELECT upper(btrim(u)) FROM unnest(assortment.effective_skus) u)
  ) fact ON true
 )
 SELECT coalesce(jsonb_agg(to_jsonb(raw_detail) ORDER BY
   CASE sku_state WHEN 'unresolved' THEN 0 WHEN 'partial' THEN 1 ELSE 2 END,raw_sku),'[]'::jsonb),
  coalesce(sum(expected),0)::int,coalesce(sum(chosen),0)::int,
  count(*) FILTER (WHERE chosen<expected)::int
 INTO result,expected_total,selected_total,unresolved FROM raw_detail;
 WITH confirmed AS(
  SELECT DISTINCT upper(btrim(u.sku)) sku FROM jsonb_array_elements(coalesce(result,'[]'::jsonb)) x
  CROSS JOIN LATERAL jsonb_array_elements_text(x->'effective_skus') u(sku)
  WHERE nullif(btrim(u.sku),'') IS NOT NULL
 ),
 sku_brands AS (
  SELECT c.sku,min(b.brand) AS brand
  FROM confirmed c
  JOIN public.price_list l ON upper(btrim(l.sku))=c.sku
  CROSS JOIN (VALUES
   ('Ресанта','ресанта|resanta'),('Вихрь','вихрь|vikhr'),
   ('Huter','huter|хутер|хютер'),('Eurolux','eurolux|евролюкс')
  ) b(brand,pattern)
  WHERE l.product ~* ('(^|[^[:alnum:]])('||b.pattern||')([^[:alnum:]]|$)')
  GROUP BY c.sku
  HAVING count(DISTINCT b.brand)=1
 ),
 by_brand AS (
  SELECT brand,jsonb_agg(sku ORDER BY sku) skus FROM sku_brands GROUP BY brand
 )
 SELECT coalesce(sum(h.revenue) FILTER (WHERE h.month>=period.sales_from),0),
  coalesce(sum(h.revenue) FILTER (WHERE h.month<period.sales_from),0),
  (SELECT coalesce(jsonb_object_agg(brand,skus),'{}'::jsonb) FROM by_brand),
  (SELECT count(*)::int FROM confirmed)
 INTO ship6,shipprev,brand_skus,unique_total FROM confirmed c
 JOIN public.purchase_history h ON h.client_id=legal_id AND upper(btrim(h.sku))=c.sku
 WHERE h.month BETWEEN period.previous_from AND period.sales_to;
 SELECT count(*),
  coalesce(sum(revenue) FILTER (WHERE month BETWEEN period.sales_from AND period.sales_to),0)
 INTO clientrows,all6 FROM public.purchase_history WHERE client_id=legal_id;
 RETURN jsonb_build_object('placement_id',p.id,'client_id',p.client_id,'legal_client_id',legal_id,'physical_point_id',bound_point,
  'unique_skus',unique_total,'sku_expected',expected_total,'sku_selected',selected_total,'unresolved_groups',unresolved,
  'ship_6m',ship6,'ship_prev_6m',shipprev,'client_history_rows',clientrows,'client_ship_6m',all6,
  'sales_from',period.sales_from,'sales_to',period.sales_to,'previous_from',period.previous_from,
  'months_loaded',period.months_loaded,'previous_months_loaded',period.previous_months_loaded,
  'rows',result,'brand_skus',brand_skus,'data_precision','monthly_customer_shipments_not_retail');
END $fast_sku$;
REVOKE ALL ON FUNCTION public.crm_stands_360_skus_v3(uuid) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stands_360_skus_v3(uuid) TO authenticated;


CREATE FUNCTION private.crm_stand_photo_proposals_v3(p_id uuid,p_client uuid,p_report jsonb,p_brand text,p_old boolean,p_matches jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH choices AS (
  SELECT private.crm_stand_sales_advice_v2(p_id,p_client,p_matches)||coalesce((
   SELECT jsonb_agg(item||jsonb_build_object('instruction',CASE item->>'key' WHEN 'photo' THEN
     'Снимите весь стенд и крупно маркировку. Уточните у продавца спрос и остатки. Запишите артикулы и количество для повторного заказа.'
     ELSE (item->>'instruction')||' Уточните, что пора пополнить, и запишите артикул и количество, которое готов заказать клиент.' END)
    ORDER BY n)
   FROM jsonb_array_elements(crm_private.stand_photo_advice_v1(p_report,p_brand,p_old))
    WITH ORDINALITY AS a(item,n)
   WHERE item->>'key' IN ('photo','verify')
  ),'[]'::jsonb) AS items
 )
 SELECT CASE WHEN items<>'[]'::jsonb THEN items ELSE jsonb_build_array(jsonb_build_object(
   'key','verify','title','Проверить остатки и пополнение стенда',
   'instruction','Сверьте с продавцом остатки и спрос по выкладке. Запишите точные артикулы и количество для заказа или причину отказа.',
   'reason','Фото стенда проверено. Остатки и возможность пополнения нужно уточнить у клиента.')) END
 FROM choices
$$;

CREATE FUNCTION private.crm_stand_photo_prepare_task_v3(p_job crm_private.stand_archive_photo_jobs_v1)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 p public.stand_placements_v236346%rowtype;
 ctx record; outlet record; route record; selected jsonb; brand text; manager_id uuid;
BEGIN
 SELECT * INTO p FROM public.stand_placements_v236346 WHERE id=p_job.placement_id;
 IF p_job.status<>'completed' OR p.status NOT IN ('active','legacy_unreconciled')
    OR p.client_id IS NULL OR nullif(btrim(p.manager_name),'') IS NULL THEN RETURN; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||p.manager_name,0));
 SELECT * INTO ctx FROM private.crm_stand_visit_context_v1(p.id,timezone('Europe/Minsk',now())::date);
 IF ctx.photo_path IS DISTINCT FROM p_job.photo_path OR EXISTS (
  SELECT 1 FROM public.tasks t
  WHERE t.ai_selection_context->>'placement_id'=p.id::text AND (
   t.source='stand_advice' AND (NOT coalesce(t.done,false) OR t.ai_selection_context->>'recognition_id'=p_job.id::text)
   OR t.source='stand_vision' AND NOT coalesce(t.done,false) AND t.title='Стенд: повторить фото-контроль'
  )
 ) THEN RETURN; END IF;
 SELECT u.id INTO manager_id FROM public.users u WHERE u.role='manager' AND u.name=p.manager_name
 ORDER BY u.created_at,u.id LIMIT 1;
 IF manager_id IS NULL THEN RETURN; END IF;
 SELECT * INTO outlet FROM private.crm_stand_task_outlet_v2(p.id);
 SELECT * INTO route FROM private.crm_stand_task_route_v2(p.client_id,p.manager_name,outlet.point_id,outlet.address,NULL)
 WHERE NOT outlet.ambiguous;
 SELECT private.crm_stand_catalog_brand_v2(t.brand) INTO brand FROM public.stand_asset_types_v236346 t WHERE t.id=p.asset_type_id;
 selected:=private.crm_stand_photo_proposals_v3(p.id,p.client_id,p_job.report,brand,
  ctx.photo_date IS NULL OR timezone('Europe/Minsk',now())::date-ctx.photo_date>30,
  private.crm_stand_photo_matches_v3(p_job.id,p_job.report))->0;
 INSERT INTO public.tasks(client_id,manager_id,manager_name,title,text,due_date,next_contact_date,done,auto_generated,
   review_status,source,basis,expected_result,reviewed_at,ai_selection_context)
 VALUES(p.client_id,manager_id,p.manager_name,selected->>'title',
   (selected->>'title')||E'\n'||(selected->>'instruction'),route.visit_date,route.visit_date,false,true,
   'approved','stand_advice',selected->>'reason',selected->>'instruction',now(),
   jsonb_build_object('placement_id',p.id,'point_id',outlet.point_id,
    'outlet_address',CASE WHEN NOT outlet.ambiguous THEN outlet.address END,
    'recognition_id',p_job.id,'photo_path',p_job.photo_path,'advice_key',selected->>'key',
    'route_id',route.route_id,'route_date',route.visit_date,'auto_prepared',true))
 ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION private.crm_stand_photo_completed_v3()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.status='completed' AND NEW.report->>'evidence_version'='3' THEN
  PERFORM private.crm_stand_photo_prepare_task_v3(NEW);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER crm_stand_photo_completed_v3 AFTER UPDATE OF status
 ON crm_private.stand_archive_photo_jobs_v1 FOR EACH ROW
 WHEN (OLD.status IS DISTINCT FROM NEW.status)
 EXECUTE FUNCTION private.crm_stand_photo_completed_v3();

-- Opening an older completed result starts the same workflow, with no bulk backfill.
CREATE FUNCTION private.crm_stand_photo_followup_v3(p_placement_id uuid,p_photo_path text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.stand_placements_v236346%rowtype; job crm_private.stand_archive_photo_jobs_v1%rowtype;
BEGIN
 p:=private.crm_stands_v3_check(p_placement_id,false);
 SELECT j.* INTO job FROM crm_private.stand_archive_photo_jobs_v1 j
 WHERE j.placement_id=p.id AND j.photo_path=p_photo_path AND j.revision='branded-shelf-20261130' AND j.status='completed';
 IF job.id IS NOT NULL THEN PERFORM private.crm_stand_photo_prepare_task_v3(job); END IF;
 RETURN private.crm_stand_photo_review_v2(p.id,p_photo_path,NULL,NULL,NULL);
END $$;

CREATE FUNCTION public.crm_stand_photo_followup_v3(p_placement_id uuid,p_photo_path text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT private.crm_stand_photo_followup_v3(p_placement_id,p_photo_path)
$$;
REVOKE ALL ON FUNCTION private.crm_stand_photo_proposals_v3(uuid,uuid,jsonb,text,boolean,jsonb),
 private.crm_stand_photo_prepare_task_v3(crm_private.stand_archive_photo_jobs_v1),private.crm_stand_photo_completed_v3(),
 private.crm_stand_photo_followup_v3(uuid,text),public.crm_stand_photo_followup_v3(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.crm_stand_photo_followup_v3(uuid,text),public.crm_stand_photo_followup_v3(uuid,text)
 TO authenticated;

CREATE OR REPLACE FUNCTION private.crm_stand_task_route_v2(
 p_client_id uuid,p_manager text,p_point_id uuid,p_address text,p_preferred text
) RETURNS TABLE(route_id uuid,visit_date date)
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT r.id,r.visit_date FROM public.route_plans r
 WHERE r.manager_name=p_manager AND r.visit_date>=timezone('Europe/Minsk',now())::date
   AND NOT coalesce(r.removed,false) AND NOT coalesce(r.visited,false)
   AND r.linked_visit_id IS NULL AND NOT coalesce(r.is_office_day,false) AND NOT coalesce(r.is_network_point,false)
   AND coalesce(r.review_status,'pending') NOT IN ('rejected','cancelled')
   AND (r.client_id=p_client_id OR p_client_id=ANY(r.linked_client_ids))
   AND ((p_point_id IS NOT NULL AND r.physical_point_id=p_point_id) OR
        (p_point_id IS NULL AND p_address IS NOT NULL
         AND regexp_replace(lower(r.address),'[^[:alnum:]]','','g') =
             regexp_replace(lower(p_address),'[^[:alnum:]]','','g')))
 ORDER BY (r.id::text IS NOT DISTINCT FROM p_preferred) DESC,r.visit_date,r.sort_order NULLS LAST,r.id LIMIT 1
$$;

CREATE OR REPLACE FUNCTION private.crm_stand_photo_review_v2(
 p_placement_id uuid,p_photo_path text,p_action_key text,p_title text,p_instruction text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 placement public.stand_placements_v236346%rowtype;
 job crm_private.stand_archive_photo_jobs_v1%rowtype;
 today date:=timezone('Europe/Minsk',now())::date;
 ctx record; outlet record; route record; existing public.tasks%rowtype;
 advice jsonb; selected jsonb; matches jsonb; stand_brand text;
 actor uuid:=(SELECT auth.uid()); assigned_manager_id uuid; task_id uuid;
 task_context jsonb;
 can_approve boolean:=coalesce(private.crm_stands_role_v236346() IN ('dfs','df'),false);
BEGIN
 IF actor IS NULL THEN RAISE EXCEPTION 'Требуется вход в CRM' USING errcode='42501'; END IF;
 placement:=private.crm_stands_v3_check(p_placement_id,p_action_key IS NOT NULL);
 IF placement.status NOT IN ('active','legacy_unreconciled') THEN
  RETURN jsonb_build_object('enabled',false);
 END IF;
 IF p_action_key IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||placement.manager_name,0));
  SELECT * INTO placement FROM public.stand_placements_v236346 WHERE id=placement.id FOR UPDATE;
  IF placement.status NOT IN ('active','legacy_unreconciled') THEN
   RAISE EXCEPTION 'Стенд больше не активен.' USING errcode='22023';
  END IF;
 END IF;
 SELECT * INTO ctx FROM private.crm_stand_visit_context_v1(placement.id,today);
 IF p_photo_path IS NULL OR ctx.photo_path IS DISTINCT FROM p_photo_path THEN
  RAISE EXCEPTION 'Фото обновилось. Откройте карточку стенда заново.' USING errcode='22023';
 END IF;
 SELECT * INTO job FROM crm_private.stand_archive_photo_jobs_v1 j
 WHERE j.placement_id=placement.id AND j.photo_path=ctx.photo_path AND j.revision='branded-shelf-20261130'
   AND j.status='completed';
 IF job.id IS NULL THEN
  IF p_action_key IS NOT NULL THEN
   RAISE EXCEPTION 'Дождитесь распознавания фото.' USING errcode='22023';
  END IF;
  RETURN jsonb_build_object('enabled',true,'recommendations','[]'::jsonb);
 END IF;

 SELECT * INTO outlet FROM private.crm_stand_task_outlet_v2(placement.id);
 SELECT * INTO route FROM private.crm_stand_task_route_v2(placement.client_id,placement.manager_name,outlet.point_id,outlet.address,NULL)
 WHERE NOT outlet.ambiguous;
 SELECT private.crm_stand_catalog_brand_v2(t.brand) INTO stand_brand
 FROM public.stand_asset_types_v236346 t WHERE t.id=placement.asset_type_id;
 matches:=private.crm_stand_photo_matches_v3(job.id,job.report);
 advice:=private.crm_stand_photo_proposals_v3(placement.id,placement.client_id,job.report,stand_brand,
  ctx.photo_date IS NULL OR today-ctx.photo_date>30,matches);
 -- Keep open commitments visible even when corrected SKU evidence changes the proposed action.
 advice:=advice||coalesce((
  SELECT jsonb_agg(jsonb_build_object('key',t.ai_selection_context->>'advice_key','title',t.title,
   'instruction',t.expected_result,'reason',t.basis) ORDER BY t.created_at)
  FROM public.tasks t
  WHERE t.source='stand_advice' AND NOT coalesce(t.done,false)
   AND t.ai_selection_context->>'placement_id'=placement.id::text
   AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(advice) a WHERE a->>'key'=t.ai_selection_context->>'advice_key')
 ),'[]'::jsonb);

 IF p_action_key IS NOT NULL THEN
  IF placement.client_id IS NULL OR nullif(btrim(placement.manager_name),'') IS NULL THEN
   RAISE EXCEPTION 'Уточните клиента, торговую точку и ответственного в карточке стенда.' USING errcode='22023';
  END IF;
  SELECT item INTO selected FROM jsonb_array_elements(advice) item WHERE item->>'key'=p_action_key;
  IF selected IS NULL OR coalesce(length(btrim(p_title)),0) NOT BETWEEN 1 AND 160
     OR coalesce(length(btrim(p_instruction)),0) NOT BETWEEN 1 AND 2000 THEN
   RAISE EXCEPTION 'Проверьте рекомендацию, название и текст задачи.' USING errcode='22023';
  END IF;
  SELECT t.* INTO existing FROM public.tasks t
  WHERE t.ai_selection_context->>'placement_id'=placement.id::text AND (
    (t.source='stand_advice' AND t.ai_selection_context->>'advice_key'=p_action_key
      AND (NOT coalesce(t.done,false) OR t.ai_selection_context->>'recognition_id'=job.id::text))
    OR (t.source='stand_vision' AND NOT coalesce(t.done,false) AND
       ((p_action_key='photo' AND t.title='Стенд: повторить фото-контроль') OR
        (p_action_key='display' AND t.title='Стенд: исправить выкладку')))
  ) ORDER BY (t.source='stand_advice') DESC,coalesce(t.done,false),t.created_at LIMIT 1 FOR UPDATE;
  IF existing.source='stand_advice' THEN
   task_id:=existing.id;
   IF existing.ai_selection_context->>'auto_prepared'='true' AND NOT coalesce(existing.done,false)
      AND NOT (existing.ai_selection_context ? 'completion_visit_id') THEN
    UPDATE public.tasks SET title=btrim(p_title),text=btrim(p_title)||E'\n'||btrim(p_instruction),
     expected_result=btrim(p_instruction),reviewed_at=now(),
     ai_selection_context=(ai_selection_context-'auto_prepared')||jsonb_build_object('confirmed_by',actor)
    WHERE id=task_id;
   END IF;
   SELECT * INTO route FROM private.crm_stand_task_route_v2(existing.client_id,existing.manager_name,
    (existing.ai_selection_context->>'point_id')::uuid,existing.ai_selection_context->>'outlet_address',
    existing.ai_selection_context->>'route_id');
  ELSE
   SELECT u.id INTO assigned_manager_id FROM public.users u WHERE u.role='manager' AND u.name=placement.manager_name
   ORDER BY u.created_at,u.id LIMIT 1;
   IF assigned_manager_id IS NULL THEN
    RAISE EXCEPTION 'У стенда нет действующего ответственного менеджера.' USING errcode='22023';
   END IF;
   task_context:=coalesce(existing.ai_selection_context,'{}'::jsonb)||jsonb_build_object(
      'placement_id',placement.id,'point_id',outlet.point_id,'outlet_address',CASE WHEN NOT outlet.ambiguous THEN outlet.address END,
      'recognition_id',job.id,'photo_path',p_photo_path,'advice_key',p_action_key,'route_id',route.route_id,'route_date',route.visit_date,
      'confirmed_by',actor,'previous_vision_task',CASE WHEN existing.id IS NOT NULL THEN to_jsonb(existing) END);
   IF existing.id IS NULL THEN
    INSERT INTO public.tasks(client_id,manager_id,manager_name,title,text,due_date,next_contact_date,done,auto_generated,
      review_status,source,basis,expected_result,reviewed_at,ai_selection_context)
    VALUES (placement.client_id,assigned_manager_id,placement.manager_name,btrim(p_title),
      btrim(p_title)||E'\n'||btrim(p_instruction),route.visit_date,route.visit_date,false,true,
      'approved','stand_advice',selected->>'reason',btrim(p_instruction),now(),task_context)
    RETURNING id INTO task_id;
   ELSE
    UPDATE public.tasks SET client_id=placement.client_id,manager_id=assigned_manager_id,manager_name=placement.manager_name,
     title=btrim(p_title),text=btrim(p_title)||E'\n'||btrim(p_instruction),
     basis=selected->>'reason',expected_result=btrim(p_instruction),review_status='approved',source='stand_advice',
     due_date=route.visit_date,next_contact_date=route.visit_date,reviewed_at=now(),ai_selection_context=task_context
    WHERE id=existing.id RETURNING id INTO task_id;
   END IF;
  END IF;
 END IF;

 RETURN jsonb_build_object('enabled',true,'can_approve',can_approve,'matches',matches,
  'recommendations',advice,'point_ambiguous',outlet.ambiguous,'outlet_address',CASE WHEN NOT outlet.ambiguous THEN outlet.address END,
  'visit_date',route.visit_date,'task_id',task_id,'saved_tasks',coalesce((
   SELECT jsonb_object_agg(t.key,jsonb_build_object('visit_date',t.due_date,'done',coalesce(t.done,false),'awaiting_photo',t.awaiting_photo,
    'auto_prepared',t.auto_prepared))
   FROM (
    SELECT DISTINCT ON (ai_selection_context->>'advice_key')
     ai_selection_context->>'advice_key' AS key,due_date,done,ai_selection_context ? 'completion_visit_id' AS awaiting_photo,
     ai_selection_context->>'auto_prepared'='true' AS auto_prepared
    FROM public.tasks
    WHERE source='stand_advice' AND ai_selection_context->>'placement_id'=placement.id::text
      AND (NOT coalesce(done,false) OR ai_selection_context->>'recognition_id'=job.id::text)
    ORDER BY ai_selection_context->>'advice_key',coalesce(done,false),created_at DESC
   ) t
  ),'{}'::jsonb));
END $$;


CREATE FUNCTION private.crm_stand_task_point_changed_v3()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE p public.stand_placements_v236346%rowtype; outlet record; route record; t record;
BEGIN
 SELECT * INTO p FROM public.stand_placements_v236346 WHERE id=NEW.placement_id;
 IF nullif(btrim(p.manager_name),'') IS NULL THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||p.manager_name,0));
 SELECT * INTO outlet FROM private.crm_stand_task_outlet_v2(p.id);
 FOR t IN SELECT id,client_id,manager_name,ai_selection_context FROM public.tasks
  WHERE source='stand_advice' AND NOT coalesce(done,false)
   AND ai_selection_context->>'placement_id'=NEW.placement_id::text
   AND NOT (ai_selection_context ? 'completion_visit_id')
   AND NOT EXISTS(SELECT 1 FROM public.route_plans r WHERE r.id::text=ai_selection_context->>'route_id'
    AND r.linked_visit_id IS NOT NULL)
  FOR UPDATE
 LOOP
  SELECT * INTO route FROM private.crm_stand_task_route_v2(t.client_id,t.manager_name,outlet.point_id,outlet.address,
   t.ai_selection_context->>'route_id') WHERE NOT outlet.ambiguous;
  UPDATE public.tasks SET due_date=route.visit_date,next_contact_date=route.visit_date,
   ai_selection_context=ai_selection_context||jsonb_build_object('point_id',outlet.point_id,
    'outlet_address',CASE WHEN NOT outlet.ambiguous THEN outlet.address END,'route_id',route.route_id,'route_date',route.visit_date)
  WHERE id=t.id;
 END LOOP;
 RETURN NULL;
END $$;
CREATE TRIGGER crm_stand_task_point_changed_v3 AFTER INSERT OR UPDATE OF physical_point_id
 ON public.stand_360_legal_bindings_v3 FOR EACH ROW EXECUTE FUNCTION private.crm_stand_task_point_changed_v3();
REVOKE ALL ON FUNCTION private.crm_stand_task_point_changed_v3() FROM PUBLIC,anon,authenticated;
