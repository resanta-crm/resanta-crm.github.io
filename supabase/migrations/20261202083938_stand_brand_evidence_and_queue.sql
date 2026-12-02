-- Count each confirmed catalog SKU once. Photo detections remain separate evidence.
CREATE OR REPLACE FUNCTION public.crm_stands_360_skus_v3(p_placement_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $fast_sku$
DECLARE p public.stand_placements_v236346%rowtype;legal_id uuid;
 result jsonb;expected_total int; selected_total int; unresolved int;
 ship6 numeric;shipprev numeric;all6 numeric;clientrows int;period record; brand_skus jsonb;
BEGIN
 p:=private.crm_stands_v3_check(p_placement_id,false);
 SELECT * INTO period FROM private.crm_stand_1c_period_v1();
 SELECT coalesce(lb.legal_client_id,p.client_id) INTO legal_id
 FROM public.stand_360_legal_bindings_v3 lb WHERE lb.placement_id=p.id;
 legal_id:=coalesce(legal_id,p.client_id);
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
 raw_detail AS (
  SELECT expanded.*,
   CASE WHEN chosen=0 THEN 'unresolved' WHEN chosen<expected THEN 'partial'
        WHEN multi_skus IS NOT NULL THEN 'verified_multi' ELSE 'exact_or_verified' END AS sku_state,
   fact.revenue AS ship_6m,fact.units AS ship_units_6m,fact.ship_rows_6m,fact.last_ship_month
  FROM expanded
  LEFT JOIN LATERAL (
   SELECT coalesce(sum(h.revenue),0) AS revenue,coalesce(sum(h.qty),0) AS units,
    count(*) AS ship_rows_6m,max(h.month) AS last_ship_month
   FROM public.purchase_history h
   WHERE h.client_id=legal_id AND h.month BETWEEN period.sales_from AND period.sales_to
    AND upper(btrim(h.sku))=ANY(SELECT upper(btrim(u)) FROM unnest(expanded.effective_skus) u)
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
  (SELECT coalesce(jsonb_object_agg(brand,skus),'{}'::jsonb) FROM by_brand)
 INTO ship6,shipprev,brand_skus FROM confirmed c
 JOIN public.purchase_history h ON h.client_id=legal_id AND upper(btrim(h.sku))=c.sku
 WHERE h.month BETWEEN period.previous_from AND period.sales_to;
 SELECT count(*),
  coalesce(sum(revenue) FILTER (WHERE month BETWEEN period.sales_from AND period.sales_to),0)
 INTO clientrows,all6 FROM public.purchase_history WHERE client_id=legal_id;
 RETURN jsonb_build_object('placement_id',p.id,'client_id',p.client_id,'legal_client_id',legal_id,
  'sku_expected',expected_total,'sku_selected',selected_total,'unresolved_groups',unresolved,
  'ship_6m',ship6,'ship_prev_6m',shipprev,'client_history_rows',clientrows,'client_ship_6m',all6,
  'sales_from',period.sales_from,'sales_to',period.sales_to,'previous_from',period.previous_from,
  'months_loaded',period.months_loaded,'previous_months_loaded',period.previous_months_loaded,
  'rows',result,'brand_skus',brand_skus,'data_precision','monthly_customer_shipments_not_retail');
END $fast_sku$;
REVOKE ALL ON FUNCTION public.crm_stands_360_skus_v3(uuid) FROM public,anon;
GRANT EXECUTE ON FUNCTION public.crm_stands_360_skus_v3(uuid) TO authenticated;

-- Keep an explicit request queued when the recognition computer is offline.
CREATE OR REPLACE FUNCTION public.crm_stand_archive_recognition_v1(p_placement_id uuid, p_action text DEFAULT 'status', p_expected_photo_path text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  placement public.stand_placements_v236346%rowtype;
  job crm_private.stand_archive_photo_jobs_v1%rowtype;
  photo text;
  worker_online boolean;
BEGIN
  IF p_action NOT IN ('status','request','retry') OR p_action IS NULL THEN
    RAISE EXCEPTION 'Invalid recognition action' USING errcode='22023';
  END IF;
  placement := private.crm_stands_v3_check(p_placement_id,false);
  SELECT c.photo_path INTO photo
    FROM private.crm_stand_visit_context_v1(placement.id,timezone('Europe/Minsk',now())::date) c;
  worker_online := EXISTS (SELECT 1 FROM crm_private.stand_archive_worker_state_v1
                          WHERE last_seen > now()-interval '2 minutes');
  IF photo IS NOT NULL THEN
    IF p_action <> 'status' AND photo=p_expected_photo_path THEN
      IF p_action = 'retry' THEN
        UPDATE crm_private.stand_archive_photo_jobs_v1
        SET status='queued',requested_by=(SELECT auth.uid()),queued_at=now(),
            error_code=NULL,lease=NULL,lease_until=NULL,attempts=0,finished_at=NULL
        WHERE placement_id=placement.id AND photo_path=photo AND revision='branded-shelf-20261130'
          AND status='failed';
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
