-- A photo can confirm an article via a literal catalog code or a unique model
-- with the brand confirmed on the same product. Visual classes stay advisory.
CREATE FUNCTION private.crm_stand_catalog_brand_v2(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
 SELECT CASE WHEN count(*)=1 THEN min(b.brand) END
 FROM (VALUES ('Ресанта','ресанта|resanta'),('Вихрь','вихрь|vikhr|vihr'),
              ('Huter','huter|hüter|хутер|хютер'),('Eurolux','eurolux|евролюкс')) b(brand,pattern)
 WHERE p_text ~* ('(^|[^[:alnum:]])('||b.pattern||')([^[:alnum:]]|$)')
$$;

CREATE FUNCTION private.crm_stand_model_text_v2(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path = '' AS $$
 SELECT regexp_replace(
   regexp_replace(translate(upper(p_text),'АВСЕНКМОРТХУ‐‑–—','ABCEHKMOPTXY----'),
                  '([[:alpha:]])[[:space:]]+([0-9])','\1-\2','g'),
   '([[:alnum:]])[[:space:]]*([-/.])[[:space:]]*([[:alnum:]])','\1\2\3','g')
$$;

CREATE FUNCTION private.crm_stand_photo_catalog_v2(p_report jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 WITH observed AS MATERIALIZED (
  SELECT x->>'id' AS product_id,
         CASE WHEN x->>'source'='ocr_exact_alias' THEN
           coalesce(private.crm_stand_catalog_brand_v2(x->>'brand'),x->>'brand') END AS brand,
         array_agg(DISTINCT code[1]) FILTER (WHERE code[1] IS NOT NULL) AS codes,
         array_agg(DISTINCT model[1]) FILTER (WHERE model[1] IS NOT NULL) AS models
  FROM jsonb_array_elements(p_report->'products') x
  CROSS JOIN LATERAL jsonb_array_elements_text(x->'ocr_lines') AS line(value)
  LEFT JOIN LATERAL regexp_matches(line.value,'(?<![[:alnum:]/])([0-9]{2,6}(?:[[:space:]]*/[[:space:]]*[0-9]{1,6}){1,4})(?![[:alnum:]/])','g') code ON true
  LEFT JOIN LATERAL regexp_matches(private.crm_stand_model_text_v2(line.value),
    '(?<![[:alnum:]/.-])((?:[[:alpha:]][-]|[[:alpha:]]{2,}[[:alpha:][:digit:]]*[-.]?)[0-9]+[[:alnum:]]*(?:[-./][[:alnum:]]+)*)(?![[:alnum:]/.-])','g') model ON true
  WHERE p_report->>'ocr_complete'='true' AND x->>'source'<>'ambiguous_ocr'
  GROUP BY x->>'id',x->>'source',x->>'brand'
 ), normalized AS (
  SELECT *, array(SELECT regexp_replace(c,'[[:space:]]','','g') FROM unnest(codes) c) AS sku_codes
  FROM observed
 ), catalog AS MATERIALIZED (
  SELECT btrim(p.sku) AS sku,p.product,private.crm_stand_catalog_brand_v2(p.product) AS brand,
         private.crm_stand_model_text_v2(p.product) AS model_title
  FROM public.price_list p WHERE EXISTS (SELECT 1 FROM normalized)
 ), candidates AS (
  SELECT o.product_id,c.*, (c.sku=ANY(o.sku_codes)) IS TRUE AS explicit_code
  FROM normalized o JOIN catalog c ON c.brand IS NOT NULL AND (
   c.sku=ANY(o.sku_codes) OR (o.brand=c.brand AND NOT c.product ~* 'запчаст|стикер|этикетк|коробк|упаковк|инструкция|руководство'
    AND EXISTS (SELECT 1 FROM unnest(o.models) m
      WHERE strpos(c.model_title,m)>0 AND EXISTS (
       SELECT 1 FROM regexp_matches(c.model_title,
        '(?<![[:alnum:]/.-])((?:[[:alpha:]][-]|[[:alpha:]]{2,}[[:alpha:][:digit:]]*[-.]?)[0-9]+[[:alnum:]]*(?:[-./][[:alnum:]]+)*)(?![[:alnum:]/.-])','g') mt
       WHERE mt[1]=m)))
  ) WHERE o.brand IS NULL OR o.brand=c.brand
 ), resolved AS (
  SELECT c.product_id,min(c.sku) AS sku,min(c.product) AS product,min(c.brand) AS brand,
         CASE WHEN bool_or(c.explicit_code) THEN 'article' ELSE 'model' END AS evidence
  FROM candidates c JOIN normalized o USING(product_id)
  WHERE c.explicit_code OR cardinality(o.sku_codes)=0
  GROUP BY c.product_id HAVING count(DISTINCT c.sku)=1
 )
 SELECT coalesce(jsonb_object_agg(product_id,to_jsonb(r)-'product_id'),'{}'::jsonb) FROM resolved r
$$;

-- Repeat clicks update the same obligation. Completed rows and their evidence
-- stay in task history. Shipment assignments and 1C deadlines have their own rules.
CREATE UNIQUE INDEX tasks_stand_advice_open_v2
ON public.tasks ((ai_selection_context->>'placement_id'),(ai_selection_context->>'advice_key'))
WHERE source='stand_advice' AND NOT coalesce(done,false);

CREATE INDEX tasks_stand_advice_route_v2
ON public.tasks (manager_id,(ai_selection_context->>'route_id'))
WHERE source='stand_advice' AND NOT coalesce(done,false);

CREATE FUNCTION private.crm_stand_task_outlet_v2(p_placement_id uuid)
RETURNS TABLE(point_id uuid,address text,ambiguous boolean)
LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT coalesce(b.physical_point_id,CASE WHEN links.n=1 THEN links.point_id END),
        nullif(btrim(p.address),''),
        b.physical_point_id IS NULL AND (links.n>1 OR (links.n=0 AND nullif(btrim(p.address),'') IS NULL))
 FROM public.stand_placements_v236346 p
 LEFT JOIN public.stand_360_legal_bindings_v3 b ON b.placement_id=p.id
 CROSS JOIN LATERAL (
  SELECT count(DISTINCT pc.point_id) AS n,min(pc.point_id::text)::uuid AS point_id
  FROM public.route_physical_point_clients pc WHERE pc.client_id=p.client_id
 ) links WHERE p.id=p_placement_id
$$;

CREATE FUNCTION private.crm_stand_task_route_v2(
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
        (p_point_id IS NULL AND r.physical_point_id IS NULL AND p_address IS NOT NULL
         AND regexp_replace(lower(r.address),'[^[:alnum:]]','','g') =
             regexp_replace(lower(p_address),'[^[:alnum:]]','','g')))
 ORDER BY (r.id::text IS NOT DISTINCT FROM p_preferred) DESC,r.visit_date,r.sort_order NULLS LAST,r.id LIMIT 1
$$;

CREATE FUNCTION private.crm_stand_task_route_sync_v2()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE managers text[]; manager text; t record; route record;
 affected_clients uuid[]:=ARRAY[]::uuid[]; affected_routes text[]:=ARRAY[]::text[];
BEGIN
 managers:=CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW.manager_name] WHEN 'DELETE' THEN ARRAY[OLD.manager_name]
                        ELSE ARRAY[OLD.manager_name,NEW.manager_name] END;
 IF TG_OP<>'INSERT' THEN
  affected_clients:=array_append(coalesce(OLD.linked_client_ids,ARRAY[]::uuid[]),OLD.client_id);
  affected_routes:=array_append(affected_routes,OLD.id::text);
 END IF;
 IF TG_OP<>'DELETE' THEN
  affected_clients:=affected_clients||array_append(coalesce(NEW.linked_client_ids,ARRAY[]::uuid[]),NEW.client_id);
  affected_routes:=array_append(affected_routes,NEW.id::text);
 END IF;
 FOR manager IN SELECT DISTINCT m FROM unnest(managers) m WHERE m IS NOT NULL ORDER BY m LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||manager,0));
 END LOOP;
 FOR t IN
  SELECT x.id,x.client_id,x.manager_name,x.ai_selection_context,x.due_date
  FROM public.tasks x
  WHERE x.source='stand_advice' AND NOT coalesce(x.done,false) AND x.manager_name=ANY(managers)
    AND (x.client_id=ANY(affected_clients) OR x.ai_selection_context->>'route_id'=ANY(affected_routes))
    AND NOT (coalesce(x.ai_selection_context,'{}'::jsonb) ? 'completion_visit_id')
    AND NOT EXISTS (
     SELECT 1 FROM public.route_plans saved
     WHERE saved.id::text=x.ai_selection_context->>'route_id' AND saved.linked_visit_id IS NOT NULL
       AND x.review_status='approved'
    )
  FOR UPDATE
 LOOP
  SELECT * INTO route FROM private.crm_stand_task_route_v2(t.client_id,t.manager_name,
      (t.ai_selection_context->>'point_id')::uuid,t.ai_selection_context->>'outlet_address',
      t.ai_selection_context->>'route_id');
  IF (t.ai_selection_context->>'route_id',t.due_date) IS DISTINCT FROM (route.route_id::text,route.visit_date) THEN
   UPDATE public.tasks SET due_date=route.visit_date,next_contact_date=route.visit_date,
    ai_selection_context=ai_selection_context||jsonb_build_object('route_id',route.route_id,'route_date',route.visit_date)
   WHERE id=t.id;
  END IF;
 END LOOP;
 RETURN NULL;
END $$;

CREATE TRIGGER crm_stand_task_route_sync_v2
AFTER INSERT OR DELETE OR UPDATE OF visit_date,manager_name,client_id,linked_client_ids,physical_point_id,
 address,removed,visited,linked_visit_id,review_status,is_office_day,is_network_point
ON public.route_plans FOR EACH ROW EXECUTE FUNCTION private.crm_stand_task_route_sync_v2();

-- Derive commercial proposals from the exact client's net 1C shipments.
-- A photographed SKU supports a stock check. A previously purchased, registered
-- stand SKU supports a repeat order when shipments in the latest period stopped.
CREATE FUNCTION private.crm_stand_sales_advice_v2(p_placement_id uuid,p_client_id uuid,p_matches jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 WITH client_account AS (
  SELECT coalesce((SELECT b.legal_client_id FROM public.stand_360_legal_bindings_v3 b
                   WHERE b.placement_id=p_placement_id),p_client_id) AS id
 ), pictured AS (
  SELECT DISTINCT value->>'sku' AS sku FROM jsonb_each(p_matches)
 ), registered AS (
  SELECT m.catalog_sku AS sku FROM public.stand_360_multi_sku_v3 m WHERE m.placement_id=p_placement_id
  UNION SELECT l.catalog_sku FROM public.stand_360_sku_links_v2 l WHERE l.placement_id=p_placement_id
  UNION SELECT i.sku FROM public.stand_placement_items_v236346 i WHERE i.placement_id=p_placement_id
 ), shipments AS (
  SELECT c.sku,c.product,exists(SELECT 1 FROM pictured f WHERE f.sku=c.sku) AS recognized,
   sum(h.qty) AS qty,
   sum(h.qty) FILTER(WHERE h.month<(period.sales_to+1-interval '2 months')::date) AS earlier_qty,
   coalesce(sum(h.qty) FILTER(WHERE h.month>=(period.sales_to+1-interval '2 months')::date),0) AS recent_qty,
   period.months_loaded=6 AS complete_history
  FROM (SELECT sku FROM pictured UNION SELECT sku FROM registered) scope
  JOIN public.price_list c ON c.sku=scope.sku
  CROSS JOIN client_account account
  CROSS JOIN private.crm_stand_1c_period_v1() period
  JOIN public.purchase_history h ON h.client_id=account.id AND h.sku=c.sku
    AND h.month BETWEEN period.sales_from AND period.sales_to
  WHERE private.crm_stand_catalog_brand_v2(c.product) IS NOT NULL
  GROUP BY c.sku,c.product,period.months_loaded
 ), replenish AS (
  SELECT * FROM shipments WHERE recognized AND qty>0
  ORDER BY (recent_qty>0) DESC,qty DESC,sku LIMIT 1
 ), restore AS (
  SELECT s.* FROM shipments s
  WHERE s.complete_history AND s.earlier_qty>0 AND s.recent_qty=0
   AND EXISTS(SELECT 1 FROM registered r WHERE r.sku=s.sku)
   AND NOT EXISTS(SELECT 1 FROM replenish r WHERE r.sku=s.sku)
  ORDER BY s.earlier_qty DESC,s.sku LIMIT 1
 ), advice AS (
  SELECT 1 AS rank,jsonb_build_object('key','replenish','title','Согласовать пополнение ходового артикула',
    'instruction','Сверьте с продавцом остаток товара '||product||' (арт. '||sku||
     '). При нехватке предложите пополнение. Зафиксируйте согласованное количество и дату заказа или причину отказа.',
    'reason','Артикул подтверждён по фото. По данным 1С за шесть закрытых месяцев клиенту отгружено '||
     qty||' шт. с учётом возвратов, из них за последние два месяца — '||recent_qty||' шт.') AS item FROM replenish
  UNION ALL
  SELECT 2,jsonb_build_object('key','restore','title','Предложить повторный заказ по артикулу '||sku,
    'instruction','Уточните у продавца спрос и остаток товара '||product||' (арт. '||sku||
      '). При наличии спроса проверьте доступность поставки, предложите повторный заказ и запишите количество и дату или причину отказа.',
    'reason','Артикул зарегистрирован за этим стендом. По 1С у клиента было '||earlier_qty||
      ' шт. нетто в предыдущие четыре месяца, за последние два закрытых месяца нет положительных нетто-отгрузок.') FROM restore
 )
 SELECT coalesce(jsonb_agg(item ORDER BY rank),'[]'::jsonb) FROM advice
$$;

CREATE FUNCTION private.crm_stand_photo_review_v2(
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
 matches:=private.crm_stand_photo_catalog_v2(job.report);
 advice:=private.crm_stand_sales_advice_v2(placement.id,placement.client_id,matches)||coalesce((
  SELECT jsonb_agg(item||jsonb_build_object('instruction',CASE item->>'key' WHEN 'photo' THEN
    'Снимите весь стенд и крупно маркировку. Уточните у продавца, по каким позициям есть спрос и нужен повторный заказ. Запишите артикулы и остатки.'
    ELSE (item->>'instruction')||' Уточните, что пора пополнить, и запишите артикул и количество, которое готов заказать клиент.' END)
    ORDER BY n) FROM jsonb_array_elements(crm_private.stand_photo_advice_v1(
    job.report,stand_brand,ctx.photo_date IS NULL OR today-ctx.photo_date>30)) WITH ORDINALITY AS a(item,n)
  WHERE item->>'key' IN ('photo','verify')
 ),'[]'::jsonb);


 IF p_action_key IS NOT NULL THEN
  IF outlet.ambiguous OR placement.client_id IS NULL OR nullif(btrim(placement.manager_name),'') IS NULL THEN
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
   task_id:=existing.id; -- A confirmation retry never changes the approved wording or creates another task.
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
      'placement_id',placement.id,'point_id',outlet.point_id,'outlet_address',outlet.address,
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
  'recommendations',advice,'point_ambiguous',outlet.ambiguous,'outlet_address',outlet.address,
  'visit_date',route.visit_date,'task_id',task_id,'saved_tasks',coalesce((
   SELECT jsonb_object_agg(t.key,jsonb_build_object('visit_date',t.due_date,'done',coalesce(t.done,false),'awaiting_photo',t.awaiting_photo))
   FROM (
    SELECT DISTINCT ON (ai_selection_context->>'advice_key')
     ai_selection_context->>'advice_key' AS key,due_date,done,ai_selection_context ? 'completion_visit_id' AS awaiting_photo
    FROM public.tasks
    WHERE source='stand_advice' AND ai_selection_context->>'placement_id'=placement.id::text
      AND (NOT coalesce(done,false) OR ai_selection_context->>'recognition_id'=job.id::text)
    ORDER BY ai_selection_context->>'advice_key',coalesce(done,false),created_at DESC
   ) t
  ),'{}'::jsonb));
END $$;

CREATE FUNCTION public.crm_stand_photo_review_v2(
 p_placement_id uuid,p_photo_path text,p_action_key text DEFAULT NULL,
 p_title text DEFAULT NULL,p_instruction text DEFAULT NULL
) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
 SELECT private.crm_stand_photo_review_v2(p_placement_id,p_photo_path,p_action_key,p_title,p_instruction)
$$;

REVOKE ALL ON FUNCTION private.crm_stand_catalog_brand_v2(text),private.crm_stand_model_text_v2(text),
 private.crm_stand_photo_catalog_v2(jsonb),private.crm_stand_sales_advice_v2(uuid,uuid,jsonb),private.crm_stand_task_outlet_v2(uuid),
 private.crm_stand_task_route_v2(uuid,text,uuid,text,text),private.crm_stand_task_route_sync_v2()
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.crm_stand_photo_review_v2(uuid,text,text,text,text),
 public.crm_stand_photo_review_v2(uuid,text,text,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.crm_stand_photo_review_v2(uuid,text,text,text,text),
 public.crm_stand_photo_review_v2(uuid,text,text,text,text) TO authenticated;

CREATE FUNCTION public.crm_stand_route_tasks_v2(p_route_ids uuid[])
RETURNS SETOF public.tasks LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
 SELECT t.* FROM public.tasks t
 WHERE t.source='stand_advice' AND t.manager_id=(SELECT auth.uid())
   AND NOT coalesce(t.done,false) AND t.review_status='approved'
   AND cardinality(p_route_ids)<=1000
   AND (t.ai_selection_context->>'route_id')=ANY(p_route_ids::text[])
 ORDER BY t.created_at,t.id
$$;
REVOKE ALL ON FUNCTION public.crm_stand_route_tasks_v2(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_stand_route_tasks_v2(uuid[]) TO authenticated;

-- The existing Vision button still owns its historical auto follow-up. If a
-- supervisor already confirmed the same action, Vision attaches to that task
-- instead of writing a second obligation or replacing the approved wording.
ALTER FUNCTION public.crm_stands_vision_task_apply_v236367(uuid,uuid) RENAME TO crm_stands_vision_task_legacy_v2;
REVOKE ALL ON FUNCTION public.crm_stands_vision_task_legacy_v2(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_stands_vision_task_legacy_v2(uuid,uuid) TO service_role;
CREATE FUNCTION public.crm_stands_vision_task_apply_v236367(p_placement_id uuid,p_vision_check_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE manager text; covered public.tasks%rowtype;
BEGIN
 SELECT p.manager_name INTO manager FROM public.stand_placements_v236346 p WHERE p.id=p_placement_id;
 PERFORM pg_advisory_xact_lock(hashtextextended('stand-route:'||manager,0));
 SELECT t.* INTO covered FROM public.tasks t
 JOIN public.stand_vision_checks_v236347 v ON v.id=p_vision_check_id AND v.placement_id=p_placement_id AND v.status='completed'
 WHERE t.source='stand_advice' AND NOT coalesce(t.done,false)
   AND t.ai_selection_context->>'placement_id'=p_placement_id::text
   AND t.ai_selection_context->>'advice_key'=CASE WHEN coalesce(v.photo_quality_score,0)<45 THEN 'photo' ELSE 'display' END
 LIMIT 1;
 IF covered.id IS NOT NULL THEN
  RETURN jsonb_build_object('ok',true,'status','already_confirmed','task_id',covered.id,'due_date',covered.due_date);
 END IF;
 RETURN public.crm_stands_vision_task_legacy_v2(p_placement_id,p_vision_check_id);
END $$;
REVOKE ALL ON FUNCTION public.crm_stands_vision_task_apply_v236367(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_stands_vision_task_apply_v236367(uuid,uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.crm_stand_archive_recognition_v1(p_placement_id uuid, p_action text DEFAULT 'status', p_expected_photo_path text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  placement public.stand_placements_v236346%rowtype;
  job crm_private.stand_archive_photo_jobs_v1%rowtype;
  photo text;
  worker_online boolean;
BEGIN
  IF p_action NOT IN ('status','request','retry','refresh') OR p_action IS NULL THEN
    RAISE EXCEPTION 'Invalid recognition action' USING errcode='22023';
  END IF;
  placement := private.crm_stands_v3_check(p_placement_id,false);
  SELECT c.photo_path INTO photo
    FROM private.crm_stand_visit_context_v1(placement.id,timezone('Europe/Minsk',now())::date) c;
  worker_online := EXISTS (SELECT 1 FROM crm_private.stand_archive_worker_state_v1
                          WHERE last_seen > now()-interval '2 minutes');
  IF photo IS NOT NULL THEN
    IF p_action <> 'status' AND photo=p_expected_photo_path THEN
      IF p_action IN ('retry','refresh') THEN
        UPDATE crm_private.stand_archive_photo_jobs_v1
        SET status='queued',requested_by=(SELECT auth.uid()),queued_at=now(),
            error_code=NULL,lease=NULL,lease_until=NULL,attempts=0,finished_at=NULL
        WHERE placement_id=placement.id AND photo_path=photo AND revision='branded-shelf-20261130'
          AND ((p_action='retry' AND status='failed') OR
               (p_action='refresh' AND status='completed' AND report->>'evidence_version' IS DISTINCT FROM '2'));
      ELSE
        INSERT INTO crm_private.stand_archive_photo_jobs_v1 (placement_id,photo_path,requested_by)
        VALUES (placement.id,photo,(SELECT auth.uid()))
        ON CONFLICT (placement_id,photo_path,revision) DO NOTHING;
      END IF;
    END IF;
    SELECT j.* INTO job FROM crm_private.stand_archive_photo_jobs_v1 j
      WHERE j.placement_id=placement.id AND j.photo_path=photo AND j.revision='branded-shelf-20261130';
  END IF;
  RETURN jsonb_build_object('worker_online',worker_online,'photo_path',photo,
      'status',coalesce(job.status,'idle'),'error',job.error_code,
      'report',CASE WHEN job.status='completed' THEN job.report END);
END $body$;

REVOKE ALL ON FUNCTION public.crm_stand_archive_recognition_v1(uuid,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.crm_stand_archive_recognition_v1(uuid,text,text) TO authenticated;

-- Preserve pilot history while projecting each obligation once in the routes.
CREATE OR REPLACE FUNCTION private.crm_stands_route_plan_v1(p_visit_date date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  actor text := private.crm_stands_user_name_v236346();
  today date := timezone('Europe/Minsk',now())::date;
  reminders jsonb;
  advice jsonb;
BEGIN
  -- This also checks the caller is an authenticated manager.
  SELECT coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) INTO reminders
    FROM public.crm_stands_route_reminders_v1(p_visit_date) r;
  IF p_visit_date IS NULL OR p_visit_date < today OR p_visit_date > today+93 THEN
    RETURN reminders;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'route_id',v.route_id,'placement_id',p.id,'stand_brand',t.brand,'asset_code',a.asset_code,
    'advice_key',v.advice_key,'advice_title',v.title,'advice_instruction',v.instruction
  ) ORDER BY v.route_id,p.id,v.created_at,v.advice_key),'[]'::jsonb) INTO advice
  FROM public.route_plans r
  JOIN crm_private.stand_visit_advice_v1 v ON v.route_id=r.id
  JOIN crm_private.stand_archive_photo_jobs_v1 j ON j.id=v.recognition_id
  JOIN public.stand_placements_v236346 p ON p.id=j.placement_id
  LEFT JOIN public.stand_asset_types_v236346 t ON t.id=p.asset_type_id
  LEFT JOIN public.stand_assets_v236346 a ON a.id=p.asset_id
  CROSS JOIN LATERAL private.crm_stand_visit_context_v1(p.id,p_visit_date) ctx
  WHERE r.visit_date=p_visit_date AND r.manager_name=actor AND p.manager_name=actor
    AND p.status IN ('active','legacy_unreconciled') AND ctx.next_route_id=r.id
    AND NOT EXISTS (
      SELECT 1 FROM public.tasks task
      WHERE task.source='stand_advice'
        AND task.ai_selection_context->>'placement_id'=p.id::text
        AND task.ai_selection_context->>'advice_key'=v.advice_key
        AND (NOT coalesce(task.done,false) OR task.ai_selection_context->>'recognition_id'=j.id::text)
    );
  RETURN coalesce((
    SELECT jsonb_agg(r) FROM jsonb_array_elements(reminders) AS scheduled(r)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(advice) AS selected(v)
      WHERE v->>'advice_key'='photo' AND v->>'route_id'=r->>'route_id'
        AND v->>'placement_id'=r->>'placement_id'
    )
  ),'[]'::jsonb) || advice;
END $fn$;

-- Generic visit completion still records the representative's decision in the
-- existing task. A stand task also needs evidence from the exact visited outlet.
CREATE FUNCTION private.crm_stand_task_complete_v2()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE saved public.visits%rowtype; photo text;
BEGIN
 SELECT v.* INTO saved FROM public.route_plans r
 JOIN public.visits v ON v.route_plan_id=r.id::text
 WHERE r.id::text=OLD.ai_selection_context->>'route_id'
   AND r.manager_name=OLD.manager_name AND r.visited AND NOT coalesce(r.removed,false)
   AND (r.linked_visit_id IS NULL OR r.linked_visit_id=v.id::text)
   AND v.manager_id=OLD.manager_id AND NOT coalesce(v.is_duplicate,false)
   AND coalesce(v.result,'') !~* '(^call$|^phone$|звонок|не застал)'
   AND (r.client_id=OLD.client_id OR OLD.client_id=ANY(r.linked_client_ids))
   AND r.physical_point_id IS NOT DISTINCT FROM (OLD.ai_selection_context->>'point_id')::uuid
   AND (r.physical_point_id IS NOT NULL OR regexp_replace(lower(r.address),'[^[:alnum:]]','','g') =
       regexp_replace(lower(OLD.ai_selection_context->>'outlet_address'),'[^[:alnum:]]','','g'))
 ORDER BY v.created_at DESC LIMIT 1;
 IF saved.id IS NULL THEN
  RAISE EXCEPTION 'Сохраните состоявшийся визит к торговой точке этой задачи.' USING errcode='22023';
 END IF;
 SELECT ph.storage_path INTO photo
 FROM public.stand_photos_v236346 ph JOIN public.stand_360_photo_sources_v1 source ON source.photo_id=ph.id
 WHERE ph.placement_id::text=OLD.ai_selection_context->>'placement_id'
   AND source.placement_id=ph.placement_id AND source.origin='manager'
   AND source.submitted_by=OLD.manager_id AND ph.stage='control'
   AND ph.storage_path IS DISTINCT FROM OLD.ai_selection_context->>'photo_path'
   AND ph.created_at>=greatest(coalesce(OLD.reviewed_at,OLD.created_at),saved.created_at)
 ORDER BY ph.created_at DESC,ph.id LIMIT 1;
 NEW.visit_id:=saved.id;
 NEW.ai_selection_context:=coalesce(OLD.ai_selection_context,'{}'::jsonb)||jsonb_build_object('completion_visit_id',saved.id);
 IF photo IS NULL THEN
  NEW.done:=false; NEW.done_at:=OLD.done_at; NEW.closed_by:=OLD.closed_by;
  NEW.done_comment:=OLD.done_comment; NEW.result_achieved:=OLD.result_achieved;
  NEW.next_step:='Загрузите новое фото в карточке стенда, чтобы завершить задачу.';
 ELSE
  NEW.proof:=photo; NEW.done_at:=now();
  NEW.closed_by:=OLD.manager_name; NEW.done_comment:='Визит и новое фото стенда сохранены.';
  NEW.result_achieved:='yes'; NEW.next_step:=NULL;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_stand_task_complete_v2 BEFORE UPDATE OF done ON public.tasks
FOR EACH ROW WHEN (OLD.source='stand_advice' AND NOT coalesce(OLD.done,false) AND NEW.done IS TRUE)
EXECUTE FUNCTION private.crm_stand_task_complete_v2();

CREATE FUNCTION private.crm_stand_task_photo_complete_v2()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF NEW.origin='manager' THEN
  -- Serialize evidence arriving while the visit is being saved.
  PERFORM 1 FROM public.tasks t
  WHERE t.source='stand_advice' AND NOT coalesce(t.done,false)
    AND t.manager_id=NEW.submitted_by AND t.ai_selection_context->>'placement_id'=NEW.placement_id::text
  ORDER BY t.id FOR UPDATE;
  UPDATE public.tasks t SET done=true
  WHERE t.source='stand_advice' AND NOT coalesce(t.done,false)
    AND t.manager_id=NEW.submitted_by AND t.ai_selection_context->>'placement_id'=NEW.placement_id::text
    AND t.ai_selection_context ? 'completion_visit_id';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER crm_stand_task_photo_complete_v2 AFTER INSERT ON public.stand_360_photo_sources_v1
FOR EACH ROW EXECUTE FUNCTION private.crm_stand_task_photo_complete_v2();

REVOKE ALL ON FUNCTION private.crm_stand_task_complete_v2(),private.crm_stand_task_photo_complete_v2()
 FROM PUBLIC,anon,authenticated;

create or replace function public.crm_stands_photo_control_v1(p_placement_id uuid,p_photo_path text,p_origin text default 'manager',p_source_note text default null)
returns jsonb language plpgsql security definer set search_path to '' as $func$
declare p public.stand_placements_v236346%rowtype;ph uuid;
v_role text:=private.crm_stands_role_v236346();v_name text:=private.crm_stands_user_name_v236346();
begin
 if (select auth.uid()) is null or v_role not in ('dfs','df','manager') then raise exception 'Нет доступа к контролю стенда';end if;
 select * into p from public.stand_placements_v236346 where id=p_placement_id for update;
 if p.id is null or p.status not in ('active','legacy_unreconciled','return_requested')
 or (v_role='manager' and p.manager_name<>v_name) then raise exception 'Стенд недоступен';end if;
 if p_origin not in ('manager','seller') then raise exception 'Неверный источник фотографии';end if;
 if p_origin='seller' and length(btrim(coalesce(p_source_note,'')))<5 then raise exception 'Укажите, от кого получено фото';end if;
 if p_photo_path is null or left(p_photo_path,length('control/'||p.id::text||'/'))<>'control/'||p.id::text||'/'
 or length(p_photo_path)>400 then raise exception 'Фото должно принадлежать этому стенду';end if;
 if not exists(select 1 from storage.objects where bucket_id='stand-files' and name=p_photo_path)
 then raise exception 'Сначала загрузите фотографию';end if;
 if exists(select 1 from public.stand_photos_v236346 where placement_id=p.id and storage_path=p_photo_path)
 then raise exception 'Эта фотография уже привязана к стенду';end if;
 insert into public.stand_photos_v236346(placement_id,stage,storage_path,comment,created_by)
 values(p.id,'control',p_photo_path,'Стенды 360° · '||case when p_origin='seller' then 'фото от продавца' else 'фото от МПП' end||
  case when nullif(btrim(coalesce(p_source_note,'')),'') is not null then ' · '||left(p_source_note,300) else '' end,(select auth.uid()))
 returning id into ph;
 insert into public.stand_360_photo_sources_v1(placement_id,photo_id,origin,source_note,submitted_by)
 values(p.id,ph,p_origin,left(nullif(btrim(coalesce(p_source_note,'')),''),300),(select auth.uid()));
 update public.stand_placements_v236346
 set last_control_at=now(),last_control_photo_path=p_photo_path,
     vision_status=null,vision_summary='Фото обновлено — ожидается проверка Vision.'
 where id=p.id;
 update public.stand_360_photo_requests_v1
 set status='fulfilled',fulfilled_at=now(),photo_id=ph
 where placement_id=p.id and status='open';
 return jsonb_build_object('ok',true,'photo_id',ph,'origin',p_origin,'sku_preserved',true,'vision_required',true,'tasks_closed',(
   SELECT count(*) FROM public.tasks t WHERE t.source='stand_advice' AND t.done
    AND t.ai_selection_context->>'placement_id'=p.id::text AND t.proof=p_photo_path
  ));
end
$func$;
