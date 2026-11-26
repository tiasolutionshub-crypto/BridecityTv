\set ON_ERROR_STOP on

-- Connect directly as bcc_playout_worker. This test is intentionally rolled back.
BEGIN;

DO $$
BEGIN
  IF session_user<>'bcc_playout_worker'
     OR current_user<>'bcc_playout_worker' THEN
    RAISE EXCEPTION 'Connect directly as bcc_playout_worker';
  END IF;
END
$$;

CREATE TEMP TABLE bcc_worker_claims(run_id uuid NOT NULL) ON COMMIT DROP;

INSERT INTO bcc_worker_claims
VALUES(public.bcc_claim_playout_run(:'schedule_id'::uuid,:'idempotency_key'));
INSERT INTO bcc_worker_claims
VALUES(public.bcc_claim_playout_run(:'schedule_id'::uuid,:'idempotency_key'));

DO $$
DECLARE claim_count integer;
DECLARE distinct_count integer;
DECLARE run_id uuid;
BEGIN
  SELECT count(*),count(DISTINCT bcc_worker_claims.run_id),min(bcc_worker_claims.run_id::text)::uuid
  INTO claim_count,distinct_count,run_id
  FROM bcc_worker_claims;
  IF claim_count<>2 OR distinct_count<>1 THEN
    RAISE EXCEPTION 'Repeated idempotency key returned different playout identities';
  END IF;
  IF public.bcc_transition_playout_run(
       run_id,'failed',NULL,'acceptance_rollback'
     )<>'failed' THEN
    RAISE EXCEPTION 'Worker could not transition its claimed run';
  END IF;
END
$$;

ROLLBACK;
