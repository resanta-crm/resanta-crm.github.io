-- Confirm catalog evidence only for an object assigned to a detected stand.
-- Loose markings and visual reference matches are kept out of SKU confirmation.
CREATE OR REPLACE FUNCTION private.crm_stand_photo_catalog_v2(p_report jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 WITH observed AS MATERIALIZED (
  SELECT x->>'id' AS product_id,
         p_report->>'evidence_version' IS DISTINCT FROM '3' OR x->>'origin'='segment' AS model_eligible,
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
    AND (p_report->>'evidence_version' IS DISTINCT FROM '3' OR nullif(x->>'shelf','') IS NOT NULL)
  GROUP BY x->>'id',x->>'source',x->>'brand',x->>'origin'
 ), normalized AS (
  SELECT *, array(SELECT DISTINCT regexp_replace(c,'[[:space:]]','','g') FROM unnest(codes) c) AS sku_codes
  FROM observed
 ), catalog AS MATERIALIZED (
  SELECT btrim(p.sku) AS sku,p.product,private.crm_stand_catalog_brand_v2(p.product) AS brand,
         private.crm_stand_model_text_v2(p.product) AS model_title
  FROM public.price_list p WHERE EXISTS (SELECT 1 FROM normalized)
 ), candidates AS (
  SELECT o.product_id,c.*, (c.sku=ANY(o.sku_codes)) IS TRUE AS explicit_code
  FROM normalized o JOIN catalog c ON c.brand IS NOT NULL AND (
   c.sku=ANY(o.sku_codes) OR (o.model_eligible AND o.brand=c.brand AND NOT c.product ~* 'запчаст|стикер|этикетк|коробк|упаковк|инструкция|руководство'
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
  WHERE (c.explicit_code OR o.sku_codes IS NULL OR cardinality(o.sku_codes)=0)
   AND (p_report->>'evidence_version' IS DISTINCT FROM '3' OR coalesce(cardinality(o.sku_codes),0)<=1)
  GROUP BY c.product_id HAVING count(DISTINCT c.sku)=1
 )
 SELECT coalesce(jsonb_object_agg(product_id,to_jsonb(r)-'product_id'),'{}'::jsonb) FROM resolved r
$$;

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
               (p_action='refresh' AND status='completed'
                 AND (report->>'evidence_version' IS DISTINCT FROM '3' OR report->>'regional_ocr'='unavailable')));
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
