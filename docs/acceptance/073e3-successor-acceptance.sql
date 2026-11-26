\set ON_ERROR_STOP on

-- Connect directly as bridecity_connect_app. SET ROLE is not sufficient because the
-- security-definer contracts intentionally check session_user.
BEGIN;

DO $$
BEGIN
  IF session_user<>'bridecity_connect_app'
     OR current_user<>'bridecity_connect_app' THEN
    RAISE EXCEPTION 'Connect directly as bridecity_connect_app';
  END IF;
  IF to_regclass('public.conference_group_messages') IS NULL
     OR to_regclass('public.conference_interactions') IS NULL
     OR to_regclass('public.conference_call_sessions') IS NULL THEN
    RAISE EXCEPTION 'Corrected migration must be committed before acceptance';
  END IF;
  IF has_table_privilege('bridecity_connect_app','public.television_playout_runs','INSERT')
     OR has_table_privilege('bridecity_connect_app','public.television_playout_runs','UPDATE')
     OR has_table_privilege('bridecity_connect_app','public.television_playout_runs','DELETE')
     OR has_function_privilege(
       'bridecity_connect_app',
       'public.bcc_claim_playout_run(uuid,text)',
       'EXECUTE'
     )
     OR has_function_privilege(
       'bridecity_connect_app',
       'public.bcc_retention_cleanup()',
       'EXECUTE'
     ) THEN
    RAISE EXCEPTION 'Application role has privileged worker permissions';
  END IF;
END
$$;

CREATE TEMP TABLE bcc_accept_fixture(
  room_id uuid NOT NULL,
  other_room_id uuid NOT NULL,
  moderator_id uuid NOT NULL,
  caller_admission_id uuid NOT NULL,
  caller_user_id uuid NOT NULL,
  callee_admission_id uuid NOT NULL,
  callee_user_id uuid NOT NULL
) ON COMMIT DROP;

INSERT INTO bcc_accept_fixture VALUES (
  :'room_id'::uuid,
  :'other_room_id'::uuid,
  :'moderator_id'::uuid,
  :'caller_admission_id'::uuid,
  :'caller_user_id'::uuid,
  :'callee_admission_id'::uuid,
  :'callee_user_id'::uuid
);

DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  IF f.room_id=f.other_room_id
     OR f.caller_user_id=f.callee_user_id
     OR NOT public.bcc_is_room_moderator(f.room_id,f.moderator_id)
     OR NOT EXISTS(
       SELECT 1 FROM public.conference_admissions
       WHERE id=f.caller_admission_id AND room_id=f.room_id
         AND user_id=f.caller_user_id AND status='admitted'
         AND role IN ('speaker','participant')
     )
     OR NOT EXISTS(
       SELECT 1 FROM public.conference_admissions
       WHERE id=f.callee_admission_id AND room_id=f.room_id
         AND user_id=f.callee_user_id AND status='admitted'
         AND role IN ('speaker','participant')
     )
     OR NOT EXISTS(
       SELECT 1 FROM public.users
       WHERE id=f.caller_user_id AND status='active'
         AND email_verified_at IS NOT NULL
     )
     OR NOT EXISTS(
       SELECT 1 FROM public.users
       WHERE id=f.callee_user_id AND status='active'
         AND email_verified_at IS NOT NULL
     ) THEN
    RAISE EXCEPTION 'Acceptance fixture identities are not valid and distinct';
  END IF;
END
$$;

CREATE TEMP TABLE bcc_accept_ids(
  interaction_id uuid NOT NULL,
  eligibility_id uuid NOT NULL,
  private_room_id uuid NOT NULL,
  invitation_id uuid NOT NULL,
  call_id uuid NOT NULL
) ON COMMIT DROP;

INSERT INTO bcc_accept_ids VALUES (
  gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid()
);

-- Positive public group message, cross-room denial, and moderator impersonation denial.
SELECT set_config('bcc.conference_admission_id',caller_admission_id::text,true),
       set_config('bcc.conference_user_id',caller_user_id::text,true)
FROM bcc_accept_fixture;
DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  IF public.bcc_group_permission(f.room_id,'can_send_group_messages') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Valid participant cannot send a group message';
  END IF;
  IF public.bcc_is_admitted(f.other_room_id,f.caller_admission_id) IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Cross-room admission was authorized';
  END IF;
  INSERT INTO public.conference_group_messages(id,room_id,sender_admission_id,body)
  VALUES(gen_random_uuid(),f.room_id,f.caller_admission_id,'073e3 acceptance rollback message');
END
$$;

SELECT set_config('bcc.conference_admission_id',caller_admission_id::text,true),
       set_config('bcc.conference_user_id',moderator_id::text,true)
FROM bcc_accept_fixture;
DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  IF public.bcc_group_permission(f.room_id,'can_send_group_messages') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Admission identity was impersonated as the moderator';
  END IF;
END
$$;

-- A room moderator can create a scoped vote and grant eligibility.
SELECT set_config('bcc.conference_admission_id','',true),
       set_config('bcc.conference_user_id',moderator_id::text,true)
FROM bcc_accept_fixture;
INSERT INTO public.conference_interactions(
  id,room_id,created_by_user_id,interaction_kind,response_mode,
  anonymity_mode,result_visibility,status,title,choices
)
SELECT a.interaction_id,f.room_id,f.moderator_id,'vote','single_choice',
       'named','after_close','open','073e3 acceptance vote','["A","B"]'::jsonb
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

INSERT INTO public.conference_interaction_eligibility(
  id,room_id,interaction_id,admission_id,granted_by_user_id
)
SELECT a.eligibility_id,f.room_id,a.interaction_id,f.caller_admission_id,f.moderator_id
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

SELECT set_config('bcc.conference_admission_id',caller_admission_id::text,true),
       set_config('bcc.conference_user_id',caller_user_id::text,true)
FROM bcc_accept_fixture;
INSERT INTO public.conference_interaction_responses(
  id,room_id,interaction_id,eligibility_id,admission_id,choice_ids
)
SELECT gen_random_uuid(),f.room_id,a.interaction_id,a.eligibility_id,
       f.caller_admission_id,'["A"]'::jsonb
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
DECLARE a bcc_accept_ids%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  SELECT * INTO STRICT a FROM bcc_accept_ids;
  BEGIN
    INSERT INTO public.conference_interaction_responses(
      id,room_id,interaction_id,eligibility_id,admission_id,choice_ids
    ) VALUES(gen_random_uuid(),f.room_id,a.interaction_id,a.eligibility_id,
             f.caller_admission_id,'["B"]'::jsonb);
    RAISE EXCEPTION 'Duplicate response was accepted';
  EXCEPTION WHEN insufficient_privilege OR raise_exception THEN
    IF SQLSTATE='42501' THEN
      NULL;
    ELSIF SQLERRM NOT IN (
      'Duplicate response or reassignment',
      'Eligibility was consumed concurrently'
    ) THEN
      RAISE;
    END IF;
  END;
END
$$;

-- Private-room invitation can be accepted only by its invited account. No member key
-- or message payload is created by this metadata authorization test.
SELECT set_config('bcc.conference_admission_id','',true),
       set_config('bcc.conference_user_id',moderator_id::text,true)
FROM bcc_accept_fixture;
INSERT INTO public.conference_private_rooms(
  id,room_id,created_by_user_id,protocol,protocol_version
)
SELECT a.private_room_id,f.room_id,f.moderator_id,'signal-protocol-compatible','1'
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

INSERT INTO public.conference_private_room_invitations(
  id,private_room_id,room_id,invited_user_id,invited_admission_id,
  invited_by_user_id,status,expires_at
)
SELECT a.invitation_id,a.private_room_id,f.room_id,f.callee_user_id,
       f.callee_admission_id,f.moderator_id,'pending',now()+interval '10 minutes'
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

SELECT set_config('bcc.conference_admission_id',caller_admission_id::text,true),
       set_config('bcc.conference_user_id',caller_user_id::text,true)
FROM bcc_accept_fixture;
DO $$
DECLARE a bcc_accept_ids%ROWTYPE;
DECLARE affected integer;
BEGIN
  SELECT * INTO STRICT a FROM bcc_accept_ids;
  UPDATE public.conference_private_room_invitations
  SET status='accepted',accepted_at=now()
  WHERE id=a.invitation_id;
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Non-recipient accepted private invitation'; END IF;
END
$$;

SELECT set_config('bcc.conference_admission_id',callee_admission_id::text,true),
       set_config('bcc.conference_user_id',callee_user_id::text,true)
FROM bcc_accept_fixture;
DO $$
DECLARE a bcc_accept_ids%ROWTYPE;
DECLARE affected integer;
BEGIN
  SELECT * INTO STRICT a FROM bcc_accept_ids;
  UPDATE public.conference_private_room_invitations
  SET status='accepted',accepted_at=now()
  WHERE id=a.invitation_id AND status='pending';
  GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>1 THEN RAISE EXCEPTION 'Invited participant could not accept invitation'; END IF;
END
$$;

-- Caller cannot accept; the recipient can accept through the database transition function.
SELECT set_config('bcc.conference_admission_id',caller_admission_id::text,true),
       set_config('bcc.conference_user_id',caller_user_id::text,true)
FROM bcc_accept_fixture;
INSERT INTO public.conference_call_sessions(
  id,room_id,caller_admission_id,callee_admission_id,caller_user_id,
  callee_user_id,media_mode,status,expires_at
)
SELECT a.call_id,f.room_id,f.caller_admission_id,f.callee_admission_id,
       f.caller_user_id,f.callee_user_id,'audio','ringing',now()+interval '1 minute'
FROM bcc_accept_ids a CROSS JOIN bcc_accept_fixture f;

DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
DECLARE a bcc_accept_ids%ROWTYPE;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  SELECT * INTO STRICT a FROM bcc_accept_ids;
  BEGIN
    PERFORM public.bcc_transition_conference_call(a.call_id,f.room_id,'accepted');
    RAISE EXCEPTION 'Caller accepted their own call';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM='Caller accepted their own call' THEN RAISE; END IF;
  END;
END
$$;

SELECT set_config('bcc.conference_admission_id',callee_admission_id::text,true),
       set_config('bcc.conference_user_id',callee_user_id::text,true)
FROM bcc_accept_fixture;
DO $$
DECLARE f bcc_accept_fixture%ROWTYPE;
DECLARE a bcc_accept_ids%ROWTYPE;
DECLARE result text;
BEGIN
  SELECT * INTO STRICT f FROM bcc_accept_fixture;
  SELECT * INTO STRICT a FROM bcc_accept_ids;
  result:=public.bcc_transition_conference_call(a.call_id,f.room_id,'accepted');
  IF result<>'accepted' THEN RAISE EXCEPTION 'Recipient call acceptance failed'; END IF;
END
$$;

ROLLBACK;
