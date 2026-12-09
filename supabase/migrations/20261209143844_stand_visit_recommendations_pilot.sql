CREATE TABLE crm_private.stand_visit_advice_pilot_v1 (
  placement_id uuid PRIMARY KEY REFERENCES public.stand_placements_v236346(id) ON DELETE CASCADE
);

CREATE TABLE crm_private.stand_visit_advice_v1 (
  route_id uuid NOT NULL,
  recognition_id uuid NOT NULL REFERENCES crm_private.stand_archive_photo_jobs_v1(id) ON DELETE CASCADE,
  advice_key text NOT NULL CHECK (advice_key IN ('photo', 'verify', 'display')),
  title text NOT NULL,
  instruction text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (route_id, recognition_id, advice_key)
);
CREATE INDEX stand_visit_advice_recognition_v1 ON crm_private.stand_visit_advice_v1 (recognition_id);

ALTER TABLE crm_private.stand_visit_advice_pilot_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_private.stand_visit_advice_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_private.stand_visit_advice_pilot_v1, crm_private.stand_visit_advice_v1
  FROM public, anon, authenticated;

-- Use the existing AI recognition output. A guessed brand is evidence for
-- checking a product on site, and never establishes a SKU or a stock level.
CREATE FUNCTION crm_private.stand_photo_advice_v1(p_report jsonb, p_brand text, p_photo_old boolean)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
 WITH products AS (
   SELECT item, n, item->>'id' AS product_id,
     coalesce(nullif(item->>'subcategory',''), nullif(item->>'category','')) AS category,
     item->>'source'='ocr_exact_alias' AND coalesce(p_report->>'ocr_complete'='true',false) AS confirmed
   FROM jsonb_array_elements(p_report->'products') WITH ORDINALITY AS items(item,n)
   WHERE jsonb_array_length(p_report->'shelves')>0 AND lower(nullif(item->>'brand',''))=lower(nullif(p_brand,''))
     AND item->>'source' IN ('ocr_exact_alias','joint_visual')
 ), display_target AS (
   SELECT p.*, coalesce(height.y_position >= shelf.top_y + 0.68*(shelf.bottom_y-shelf.top_y)
     AND shelf.bottom_y-shelf.top_y>=0.10, false) AS near_bottom
   FROM products p
   LEFT JOIN LATERAL (
     SELECT avg((pt->>1)::numeric) AS y_position
     FROM jsonb_array_elements(p.item->'outline') AS points(pt)
   ) height ON true
   LEFT JOIN LATERAL (
     SELECT min((pt->>1)::numeric) AS top_y,max((pt->>1)::numeric) AS bottom_y
     FROM jsonb_array_elements(p_report->'shelves') AS shelves(s)
     CROSS JOIN LATERAL jsonb_array_elements(s->'outline') AS points(pt)
     WHERE s->>'id'=p.item->>'shelf'
   ) shelf ON true
   WHERE p.confirmed
   ORDER BY near_bottom DESC,p.n LIMIT 1
 ), verify_target AS (
   SELECT * FROM products WHERE NOT confirmed ORDER BY n LIMIT 1
 ), advice AS (
   SELECT 1 AS rank,'photo' AS key,
     CASE WHEN jsonb_array_length(p_report->'shelves')=0 THEN 'Переснять стенд целиком'
          ELSE 'Обновить фото стенда' END AS title,
     'Снимите стенд прямо, целиком и с читаемыми ценниками. Загрузите снимок в карточку стенда.' AS instruction,
     CASE WHEN jsonb_array_length(p_report->'shelves')=0 THEN 'На снимке не удалось выделить стенд.'
          WHEN jsonb_array_length(p_report->'products')=0 THEN 'На снимке не удалось выделить товары.'
          ELSE 'Фото сделано больше 30 дней назад.' END AS reason,
     NULL::text AS product_id,NULL::bigint AS product_number
   WHERE coalesce(p_photo_old,false) OR jsonb_array_length(p_report->'shelves')=0
         OR jsonb_array_length(p_report->'products')=0
   UNION ALL
   SELECT 2,'verify','Сверить товар №'||p.n||' на стенде',
     'Посмотрите маркировку на товаре №'||p.n||', запишите модель и уточните у продавца наличие в точке.',
     'Распознавание предположило бренд '||p_brand||coalesce(' · '||p.category,'')||'. Модель по фото не подтверждена.',
     p.product_id,p.n
   FROM verify_target p
   UNION ALL
   SELECT 2,'verify','Сверить выкладку '||p_brand,
     'Найдите товары '||p_brand||' на стенде, уточните у продавца модели и проверьте, видны ли ценники.',
     'На фото не удалось связать конкретный товар с брендом этого стенда.',
     NULL::text,NULL::bigint
   WHERE nullif(p_brand,'') IS NOT NULL AND jsonb_array_length(p_report->'shelves')>0
     AND jsonb_array_length(p_report->'products')>0 AND NOT EXISTS (SELECT 1 FROM products)
   UNION ALL
   SELECT 3,'display',CASE WHEN p.near_bottom THEN 'Проверить место товара №'||p.n
     ELSE 'Проверить ценник товара №'||p.n END,
     CASE WHEN p.near_bottom THEN
       'Если выкладка сохранилась и товар №'||p.n||' в наличии, обсудите с продавцом перенос на более заметное место. Проверьте, что ценник виден.'
     ELSE 'Проверьте, что у товара №'||p.n||' на стенде есть читаемый ценник и модель совпадает с ценником.' END,
     'На товаре распознана надпись '||p_brand||coalesce(' · '||p.category,'')||
       CASE WHEN p.near_bottom THEN '. На фото товар расположен в нижней части стенда.' ELSE '.' END,
     p.product_id,p.n
   FROM display_target p
 )
 SELECT coalesce(jsonb_agg(to_jsonb(advice)-'rank' ORDER BY rank),'[]'::jsonb) FROM advice
$fn$;
REVOKE ALL ON FUNCTION crm_private.stand_photo_advice_v1(jsonb,text,boolean) FROM public,anon,authenticated;

CREATE FUNCTION public.crm_stand_visit_advice_v1(
  p_placement_id uuid,p_photo_path text,p_action_key text DEFAULT NULL,
  p_route_id uuid DEFAULT NULL,p_visit_date date DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $fn$
DECLARE
  placement public.stand_placements_v236346%rowtype;
  recognition crm_private.stand_archive_photo_jobs_v1%rowtype;
  today date := timezone('Europe/Minsk',now())::date;
  ctx record;
  advice jsonb;
  selected jsonb;
  stand_brand text;
BEGIN
  placement := private.crm_stands_v3_check(p_placement_id,false);
  IF placement.status NOT IN ('active','legacy_unreconciled') OR NOT EXISTS (
    SELECT 1 FROM crm_private.stand_visit_advice_pilot_v1 pilot WHERE pilot.placement_id=placement.id
  ) THEN
    IF p_action_key IS NOT NULL THEN
      RAISE EXCEPTION 'Рекомендации для этого стенда недоступны.' USING errcode='42501';
    END IF;
    RETURN jsonb_build_object('enabled',false);
  END IF;

  SELECT * INTO ctx FROM private.crm_stand_visit_context_v1(placement.id,today);
  IF p_photo_path IS NULL OR ctx.photo_path IS DISTINCT FROM p_photo_path THEN
    RAISE EXCEPTION 'Фото обновилось. Откройте карточку стенда заново.' USING errcode='22023';
  END IF;
  SELECT * INTO recognition FROM crm_private.stand_archive_photo_jobs_v1 j
    WHERE j.placement_id=placement.id AND j.photo_path=ctx.photo_path
      AND j.revision='branded-shelf-20261130' AND j.status='completed';
  IF recognition.id IS NULL THEN
    IF p_action_key IS NOT NULL THEN
      RAISE EXCEPTION 'Дождитесь распознавания фото.' USING errcode='22023';
    END IF;
    RETURN jsonb_build_object('enabled',true,'recommendations','[]'::jsonb);
  END IF;

  SELECT t.brand INTO stand_brand FROM public.stand_asset_types_v236346 t WHERE t.id=placement.asset_type_id;
  advice := crm_private.stand_photo_advice_v1(recognition.report,stand_brand,today-ctx.photo_date>30);
  IF p_action_key IS NOT NULL THEN
    IF ctx.next_route_id IS NULL OR ctx.point_ambiguous
       OR ctx.next_route_id IS DISTINCT FROM p_route_id OR ctx.next_visit_date IS DISTINCT FROM p_visit_date THEN
      RAISE EXCEPTION 'Следующий визит изменился. Проверьте дату и добавьте рекомендацию заново.' USING errcode='22023';
    END IF;
    SELECT item INTO selected FROM jsonb_array_elements(advice) AS recommendations(item)
      WHERE item->>'key'=p_action_key;
    IF selected IS NULL THEN
      RAISE EXCEPTION 'Рекомендация обновилась. Откройте карточку стенда заново.' USING errcode='22023';
    END IF;
    INSERT INTO crm_private.stand_visit_advice_v1 (route_id,recognition_id,advice_key,title,instruction,created_by)
    VALUES (ctx.next_route_id,recognition.id,p_action_key,selected->>'title',selected->>'instruction',(SELECT auth.uid()))
    ON CONFLICT (route_id,recognition_id,advice_key) DO NOTHING;
  END IF;

  RETURN jsonb_build_object('enabled',true,'recommendations',advice,'point_ambiguous',ctx.point_ambiguous,
    'route_id',ctx.next_route_id,'visit_date',ctx.next_visit_date,'saved_keys',coalesce((
       SELECT jsonb_agg(v.advice_key) FROM crm_private.stand_visit_advice_v1 v
       WHERE v.route_id=ctx.next_route_id AND v.recognition_id=recognition.id
     ),'[]'::jsonb));
END $fn$;
REVOKE ALL ON FUNCTION public.crm_stand_visit_advice_v1(uuid,text,text,uuid,date) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stand_visit_advice_v1(uuid,text,text,uuid,date) TO authenticated;

CREATE FUNCTION public.crm_stands_route_plan_v1(p_visit_date date)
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
    AND p.status IN ('active','legacy_unreconciled') AND ctx.next_route_id=r.id;
  RETURN coalesce((
    SELECT jsonb_agg(r) FROM jsonb_array_elements(reminders) AS scheduled(r)
    WHERE NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(advice) AS selected(v)
      WHERE v->>'advice_key'='photo' AND v->>'route_id'=r->>'route_id'
        AND v->>'placement_id'=r->>'placement_id'
    )
  ),'[]'::jsonb) || advice;
END $fn$;
REVOKE ALL ON FUNCTION public.crm_stands_route_plan_v1(date) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stands_route_plan_v1(date) TO authenticated;
