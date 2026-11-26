\set ON_ERROR_STOP on

-- Connect directly as bcc_retention_worker. This rolls back all cleanup effects.
BEGIN;

DO $$
BEGIN
  IF session_user<>'bcc_retention_worker'
     OR current_user<>'bcc_retention_worker' THEN
    RAISE EXCEPTION 'Connect directly as bcc_retention_worker';
  END IF;
  IF NOT has_function_privilege(
    'bcc_retention_worker','public.bcc_retention_cleanup()','EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Retention worker is missing its restricted cleanup grant';
  END IF;
  IF has_table_privilege(
    'bcc_retention_worker','public.conference_group_messages','DELETE'
  ) OR has_table_privilege(
    'bcc_retention_worker','public.conference_call_sessions','UPDATE'
  ) THEN
    RAISE EXCEPTION 'Retention worker received direct table mutation privileges';
  END IF;
END
$$;

SELECT public.bcc_retention_cleanup();

ROLLBACK;
