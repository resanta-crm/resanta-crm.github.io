-- Archive-based shelf recognition runs in an outbound worker with its own key.
-- Source photos, sales, SKU approvals and the previous photo audit are independent.
CREATE TABLE crm_private.stand_archive_worker_state_v1 (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  last_seen timestamptz
);

CREATE TABLE crm_private.stand_archive_photo_jobs_v1 (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  placement_id uuid NOT NULL REFERENCES public.stand_placements_v236346(id) ON DELETE CASCADE,
  photo_path text NOT NULL CHECK (length(photo_path) BETWEEN 1 AND 400),
  revision text NOT NULL DEFAULT 'branded-shelf-20261130',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','completed','failed')),
  requested_by uuid NOT NULL,
  queued_at timestamptz NOT NULL DEFAULT now(),
  lease uuid,
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 2),
  finished_at timestamptz,
  error_code text CHECK (error_code IN ('PHOTO_REPLACED','PHOTO_UNAVAILABLE','INFERENCE_FAILED','WORKER_INTERRUPTED','REPORT_INVALID')),
  report jsonb CHECK (report IS NULL OR (jsonb_typeof(report) = 'object' AND octet_length(report::text) <= 600000)),
  CHECK (status <> 'completed' OR report IS NOT NULL),
  UNIQUE (placement_id, photo_path, revision)
);

CREATE INDEX stand_archive_photo_jobs_ready_v1 ON crm_private.stand_archive_photo_jobs_v1 (queued_at, id)
  WHERE status = 'queued';
CREATE INDEX stand_archive_photo_jobs_lease_v1 ON crm_private.stand_archive_photo_jobs_v1 (lease_until)
  WHERE status = 'processing';
ALTER TABLE crm_private.stand_archive_worker_state_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE crm_private.stand_archive_photo_jobs_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON crm_private.stand_archive_worker_state_v1, crm_private.stand_archive_photo_jobs_v1
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.crm_stand_archive_recognition_v1(p_placement_id uuid, p_action text DEFAULT 'status', p_expected_photo_path text DEFAULT NULL)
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
    IF p_action <> 'status' AND worker_online AND photo=p_expected_photo_path THEN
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

CREATE FUNCTION public.crm_stand_archive_worker_v1(
  p_key_hash text, p_action text, p_job_id uuid DEFAULT NULL, p_lease uuid DEFAULT NULL,
  p_report jsonb DEFAULT NULL, p_error text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $body$
DECLARE
  job crm_private.stand_archive_photo_jobs_v1%rowtype;
  photo text;
BEGIN
  -- Updating this singleton serializes duplicate claims and only exposes a
  -- narrow, keyed worker protocol to the service role.
  UPDATE crm_private.stand_archive_worker_state_v1 SET last_seen=now()
    WHERE singleton AND key_hash=p_key_hash;
  IF NOT FOUND THEN RAISE EXCEPTION 'Worker access denied' USING errcode='42501'; END IF;

  IF p_action = 'claim' THEN
    UPDATE crm_private.stand_archive_photo_jobs_v1
      SET status=CASE WHEN attempts<2 THEN 'queued' ELSE 'failed' END,
          error_code=CASE WHEN attempts>=2 THEN 'WORKER_INTERRUPTED' END,
          finished_at=CASE WHEN attempts>=2 THEN now() END,lease=NULL,lease_until=NULL
      WHERE status='processing' AND lease_until<=now();
    IF EXISTS (SELECT 1 FROM crm_private.stand_archive_photo_jobs_v1 WHERE status='processing') THEN
      RETURN jsonb_build_object('job',NULL);
    END IF;
    SELECT j.* INTO job FROM crm_private.stand_archive_photo_jobs_v1 j
      WHERE j.status='queued' ORDER BY j.queued_at,j.id LIMIT 1 FOR UPDATE SKIP LOCKED;
    IF NOT FOUND THEN RETURN jsonb_build_object('job',NULL); END IF;

    SELECT c.photo_path INTO photo
      FROM public.stand_placements_v236346 p
      CROSS JOIN LATERAL private.crm_stand_visit_context_v1(p.id,timezone('Europe/Minsk',now())::date) c
      WHERE p.id=job.placement_id AND p.status IN ('active','legacy_unreconciled','return_requested');
    IF photo IS DISTINCT FROM job.photo_path THEN
      UPDATE crm_private.stand_archive_photo_jobs_v1 SET status='failed',error_code='PHOTO_REPLACED',finished_at=now()
        WHERE id=job.id;
      RETURN jsonb_build_object('job',NULL);
    END IF;

    UPDATE crm_private.stand_archive_photo_jobs_v1
       SET status='processing',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '10 minutes'
       WHERE id=job.id RETURNING * INTO job;
    RETURN jsonb_build_object('job',jsonb_build_object('id',job.id,'lease',job.lease,'photo_path',job.photo_path));
  END IF;

  IF p_action NOT IN ('heartbeat','finish') OR p_action IS NULL THEN
    RAISE EXCEPTION 'Invalid worker action' USING errcode='22023';
  END IF;
  SELECT j.* INTO job FROM crm_private.stand_archive_photo_jobs_v1 j WHERE j.id=p_job_id FOR UPDATE;
  IF NOT FOUND OR p_lease IS NULL OR job.lease IS DISTINCT FROM p_lease THEN
    RAISE EXCEPTION 'Job lease no longer valid' USING errcode='22023';
  END IF;
  IF p_action='finish' AND job.status IN ('completed','failed') THEN
    RETURN jsonb_build_object('ok',true);
  END IF;
  IF job.status<>'processing' OR job.lease_until<=now() THEN
    RAISE EXCEPTION 'Job lease expired' USING errcode='22023';
  END IF;
  IF p_action='heartbeat' THEN
    UPDATE crm_private.stand_archive_photo_jobs_v1 SET lease_until=now()+interval '10 minutes' WHERE id=job.id;
    RETURN jsonb_build_object('ok',true);
  END IF;
  IF p_error IS NULL AND (p_report IS NULL OR p_report->>'revision' IS DISTINCT FROM job.revision) THEN
    RAISE EXCEPTION 'Invalid model report' USING errcode='22023';
  END IF;
  UPDATE crm_private.stand_archive_photo_jobs_v1
    SET status=CASE WHEN p_error IS NULL THEN 'completed' ELSE 'failed' END,
        report=CASE WHEN p_error IS NULL THEN p_report END,error_code=p_error,
        finished_at=now(),lease_until=NULL
    WHERE id=job.id;
  RETURN jsonb_build_object('ok',true);
END $body$;

REVOKE ALL ON FUNCTION public.crm_stand_archive_worker_v1(text,text,uuid,uuid,jsonb,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_stand_archive_worker_v1(text,text,uuid,uuid,jsonb,text) TO service_role;
