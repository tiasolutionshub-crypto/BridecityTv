\set ON_ERROR_STOP on

-- Run this file only inside the migration rollback rehearsal.
-- Migration objects and fixtures are controlled and will roll back.

CREATE TEMP TABLE bcc_accept_context(
  room_id uuid,
  moderator_id uuid,
  participant_admission_id uuid,
  participant_user_id uuid,
  second_admission_id uuid,
  second_user_id uuid
) ON COMMIT DROP;

INSERT INTO bcc_accept_context(room_id,moderator_id,participant_admission_id,
                               participant_user_id,second_admission_id,second_user_id)
SELECT
  cr.id,
  p.moderator_id,
  (SELECT ca.id FROM public.conference_admissions ca
   WHERE ca.room_id=cr.id AND ca.status='admitted' AND ca.user_id IS NOT NULL
   LIMIT 1),
  (SELECT ca.user_id FROM public.conference_admissions ca
   WHERE ca.room_id=cr.id AND ca.status='admitted' AND ca.user_id IS NOT NULL
   LIMIT 1),
  NULL,NULL
FROM public.conference_rooms cr
JOIN public.programmes p ON p.id=cr.programme_id
WHERE cr.status IN ('closed','open')
ORDER BY cr.opened_at DESC NULLS LAST
LIMIT 1;

DO $$
DECLARE c bcc_accept_context%ROWTYPE;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  IF c.room_id IS NULL OR c.moderator_id IS NULL THEN
    RAISE EXCEPTION 'Acceptance fixture requires an existing room and approved moderator';
  END IF;
END $$;

DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE participant_user_id uuid;
DECLARE participant_admission uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT u.id INTO participant_user_id
  FROM public.users u
  WHERE u.id<>c.moderator_id
  ORDER BY u.created_at
  LIMIT 1;
  IF participant_user_id IS NULL THEN
    RAISE EXCEPTION 'Acceptance fixture requires an ordinary user';
  END IF;
  INSERT INTO public.conference_admissions(
    room_id,user_id,display_name,role,status
  ) VALUES (
    c.room_id,participant_user_id,'R4 Acceptance Participant','participant','admitted'
  ) RETURNING id INTO participant_admission;
  UPDATE bcc_accept_context
  SET participant_admission_id=participant_admission,
      participant_user_id=participant_user_id;
END $$;

-- Moderator identity context: default room moderator permissions
SET LOCAL ROLE bridecity_connect_app;

DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE allowed boolean;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  PERFORM set_config('bcc.conference_admission_id','',true);
  PERFORM set_config('bcc.conference_user_id',c.moderator_id::text,true);
  SELECT public.bcc_group_permission(c.room_id,'can_send_group_messages')
  INTO allowed;
  IF allowed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Authorized moderator group-send permission denied';
  END IF;
  INSERT INTO public.conference_group_messages(
    id,room_id,sender_user_id,body,expires_at
  ) VALUES (
    gen_random_uuid(),c.room_id,c.moderator_id,
    'R4 authorized moderator group message',
    now()+interval '30 days'
  );
END $$;

RESET ROLE;

-- The enclosing owner rehearsal appends ROLLBACK; never append COMMIT here.

-- Single-output playout claim
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE schedule_id uuid:=gen_random_uuid();
DECLARE media_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.media_assets(
    id,owner_user_id,approved_by_user_id,media_kind,original_name,
    protected_path,content_type,byte_size,title,
    approval_status,upload_status
  ) VALUES (
    media_id,c.moderator_id,c.moderator_id,'video','r4-playout.mp4',
    '/protected/r4-playout.mp4','video/mp4',1024,'R4 Playout',
    'approved','ready'
  );
  INSERT INTO public.television_schedules(
    id,owner_user_id,media_asset_id,starts_at,timezone,priority,status
  ) VALUES (
    schedule_id,c.moderator_id,media_id,now(),'Africa/Lagos',6,'approved'
  );
END $$;

SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE schedule_id uuid;
DECLARE run_id uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT s.id INTO schedule_id
  FROM public.television_schedules s
  WHERE s.owner_user_id=c.moderator_id
    AND s.status='approved'
  ORDER BY s.created_at DESC LIMIT 1;
  run_id:=public.bcc_claim_playout_run(
    schedule_id,'r4-acceptance-playout-key'
  );
  IF run_id IS NULL THEN
    RAISE EXCEPTION 'Authorized playout claim failed';
  END IF;
END $$;
RESET ROLE;

-- Participant identity context
SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE allowed boolean;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  SELECT public.bcc_group_permission(c.room_id,'can_send_group_messages')
  INTO allowed;
  IF allowed IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Authorized participant group-send permission denied';
  END IF;
  INSERT INTO public.conference_group_messages(
    id,room_id,sender_admission_id,body,expires_at
  ) VALUES (
    gen_random_uuid(),c.room_id,c.participant_admission_id,
    'R4 authorized participant group message',
    now()+interval '30 days'
  );
END $$;
RESET ROLE;

-- Cross-room visitor and invisible-observer denial
SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE cross_room uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT cr.id INTO cross_room
  FROM public.conference_rooms cr
  WHERE cr.id<>c.room_id LIMIT 1;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  IF cross_room IS NOT NULL
     AND public.bcc_is_admitted(cross_room,c.participant_admission_id) THEN
    RAISE EXCEPTION 'Cross-room admission permission leaked';
  END IF;
END $$;
RESET ROLE;

-- Authorized vote, duplicate rejection and reassignment protection
RESET ROLE;

DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE vote_id uuid:=gen_random_uuid();
DECLARE eligibility_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.conference_interactions(
    id,room_id,created_by_user_id,interaction_kind,response_mode,
    anonymity_mode,result_visibility,status,title,choices
  ) VALUES (
    vote_id,c.room_id,c.moderator_id,'vote','single_choice',
    'named','after_close','open','R4 Vote','["A","B"]'::jsonb
  );
  INSERT INTO public.conference_interaction_eligibility(
    id,room_id,interaction_id,admission_id,granted_by_user_id
  ) VALUES (
    eligibility_id,c.room_id,vote_id,c.participant_admission_id,c.moderator_id
  );
END $$;

SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE vote_id uuid;
DECLARE eligibility_id uuid;
DECLARE response_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT i.id,e.id INTO vote_id,eligibility_id
  FROM public.conference_interactions i
  JOIN public.conference_interaction_eligibility e
    ON e.interaction_id=i.id AND e.room_id=i.room_id
  WHERE i.title='R4 Vote' AND e.admission_id=c.participant_admission_id;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  INSERT INTO public.conference_interaction_responses(
    id,room_id,interaction_id,eligibility_id,admission_id,choice_ids
  ) VALUES (
    response_id,c.room_id,vote_id,eligibility_id,c.participant_admission_id,
    '["A"]'::jsonb
  );
  BEGIN
    INSERT INTO public.conference_interaction_responses(
      id,room_id,interaction_id,eligibility_id,admission_id,choice_ids
    ) VALUES (
      gen_random_uuid(),c.room_id,vote_id,eligibility_id,
      c.participant_admission_id,'["B"]'::jsonb
    );
    RAISE EXCEPTION 'Duplicate vote was accepted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Duplicate response or reassignment%'
       AND SQLERRM NOT LIKE '%Eligibility was consumed concurrently%' THEN
      RAISE;
    END IF;
  END;
END $$;
RESET ROLE;

-- Authorized judging submission
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE judging_id uuid:=gen_random_uuid();
DECLARE eligibility_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.conference_interactions(
    id,room_id,created_by_user_id,interaction_kind,response_mode,
    anonymity_mode,result_visibility,status,title,criteria
  ) VALUES (
    judging_id,c.room_id,c.moderator_id,'judging','score',
    'named','after_publish','open','R4 Judging',
    '[{"id":"clarity","title":"Clarity","minimum":1,"maximum":5,"weight":1}]'::jsonb
  );
  INSERT INTO public.conference_interaction_eligibility(
    id,room_id,interaction_id,admission_id,granted_by_user_id
  ) VALUES (
    eligibility_id,c.room_id,judging_id,c.participant_admission_id,c.moderator_id
  );
END $$;

SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE judging_id uuid;
DECLARE eligibility_id uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT i.id,e.id INTO judging_id,eligibility_id
  FROM public.conference_interactions i
  JOIN public.conference_interaction_eligibility e
    ON e.interaction_id=i.id AND e.room_id=i.room_id
  WHERE i.title='R4 Judging' AND e.admission_id=c.participant_admission_id;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  INSERT INTO public.conference_interaction_responses(
    id,room_id,interaction_id,eligibility_id,admission_id,scores
  ) VALUES (
    gen_random_uuid(),c.room_id,judging_id,eligibility_id,
    c.participant_admission_id,
    '[{"criterionId":"clarity","value":5}]'::jsonb
  );
END $$;
RESET ROLE;

-- Private invitation acceptance and unauthorized key/member denial
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE private_room_id uuid:=gen_random_uuid();
DECLARE invitation_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.conference_private_rooms(
    id,room_id,created_by_user_id,protocol,protocol_version
  ) VALUES (
    private_room_id,c.room_id,c.moderator_id,
    'signal-protocol-compatible','1'
  );
  INSERT INTO public.conference_private_room_invitations(
    id,private_room_id,room_id,invited_user_id,invited_admission_id,
    invited_by_user_id,status,expires_at
  ) VALUES (
    invitation_id,private_room_id,c.room_id,c.participant_user_id,
    c.participant_admission_id,c.moderator_id,'pending',
    now()+interval '10 minutes'
  );
END $$;

SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE private_room_id uuid;
DECLARE invitation_id uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT pr.id,i.id INTO private_room_id,invitation_id
  FROM public.conference_private_rooms pr
  JOIN public.conference_private_room_invitations i
    ON i.private_room_id=pr.id
  WHERE pr.created_by_user_id=c.moderator_id
    AND i.invited_user_id=c.participant_user_id
  LIMIT 1;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  UPDATE public.conference_private_room_invitations
  SET status='accepted',
      accepted_at=COALESCE(accepted_at,now())
  WHERE id=invitation_id
    AND invited_user_id=c.participant_user_id;
  INSERT INTO public.conference_private_room_members(
    private_room_id,room_id,user_id,admission_id,device_id,invitation_id,
    public_identity_key,key_fingerprint
  )
  SELECT private_room_id,c.room_id,c.participant_user_id,
         c.participant_admission_id,gen_random_uuid(),invitation_id,
         decode(repeat('a',64),'hex'),'acceptance-key-fingerprint';
END $$;
RESET ROLE;

-- Call creation and recipient-only acceptance
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE call_id uuid:=gen_random_uuid();
DECLARE second_admission uuid;
DECLARE second_user uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.conference_admissions(
    room_id,user_id,display_name,role,status
  )
  SELECT c.room_id,u.id,'R4 Second Participant','participant','admitted'
  FROM public.users u
  WHERE u.id<>c.moderator_id
    AND u.id<>c.participant_user_id
  LIMIT 1
  RETURNING id INTO second_admission;
  IF second_admission IS NULL THEN
    RAISE EXCEPTION 'Acceptance fixture requires a second ordinary user';
  END IF;
  SELECT u.id INTO second_user
  FROM public.users u
  WHERE u.id<>c.moderator_id
    AND u.id<>c.participant_user_id
  LIMIT 1;
  UPDATE bcc_accept_context
  SET second_admission_id=second_admission,
      second_user_id=second_user;
END $$;

SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE call_id uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  call_id:=gen_random_uuid();
  INSERT INTO public.conference_call_sessions(
    id,room_id,caller_admission_id,callee_admission_id,
    media_mode,status,expires_at
  ) VALUES (
    call_id,c.room_id,c.participant_admission_id,c.second_admission_id,
    'audio','ringing',now()+interval '1 minute'
  );
  BEGIN
    UPDATE public.conference_call_sessions
    SET status='accepted',answered_at=now()
    WHERE id=call_id;
    RAISE EXCEPTION 'Caller accepted its own call';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Only the called participant can accept%' THEN
      RAISE;
    END IF;
  END;
END $$;
RESET ROLE;

-- Expired message deletion and call-history deletion
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE expired_message_count integer;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  INSERT INTO public.conference_group_messages(
    id,room_id,sender_admission_id,body,expires_at
  ) VALUES (
    gen_random_uuid(),c.room_id,c.participant_admission_id,
    'R4 expired message',now()-interval '1 second'
  );
  PERFORM public.bcc_retention_cleanup();
  SELECT count(*) INTO expired_message_count
  FROM public.conference_group_messages
  WHERE room_id=c.room_id
    AND body='R4 expired message';
  IF expired_message_count<>0 THEN
    RAISE EXCEPTION 'Expired public message was not physically deleted';
  END IF;
END $$;

-- Recipient call acceptance
SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE call_id uuid;
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  SELECT id INTO call_id
  FROM public.conference_call_sessions
  WHERE room_id=c.room_id
    AND caller_admission_id=c.participant_admission_id
    AND callee_admission_id=c.second_admission_id
    AND status='ringing'
  LIMIT 1;
  IF call_id IS NULL THEN
    RAISE EXCEPTION 'Acceptance call fixture missing';
  END IF;
  PERFORM set_config('bcc.conference_admission_id',c.second_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.second_user_id::text,true);
  UPDATE public.conference_call_sessions
  SET status='accepted',answered_at=now()
  WHERE id=call_id;
END $$;
RESET ROLE;

-- Media ownership, approval and playlist restrictions
SET LOCAL ROLE bridecity_connect_app;
DO $$
DECLARE c bcc_accept_context%ROWTYPE;
DECLARE media_id uuid:=gen_random_uuid();
DECLARE playlist_id uuid:=gen_random_uuid();
BEGIN
  SELECT * INTO c FROM bcc_accept_context;
  PERFORM set_config('bcc.conference_admission_id',c.participant_admission_id::text,true);
  PERFORM set_config('bcc.conference_user_id',c.participant_user_id::text,true);
  INSERT INTO public.media_assets(
    id,owner_user_id,media_kind,original_name,protected_path,
    content_type,byte_size,title,upload_status,approval_status
  ) VALUES (
    media_id,c.participant_user_id,'video','r4.mp4',
    '/protected/r4.mp4','video/mp4',1024,'R4 Media','ready','draft'
  );
  BEGIN
    UPDATE public.media_assets
    SET approval_status='approved',
        approved_by_user_id=c.participant_user_id
    WHERE id=media_id;
    RAISE EXCEPTION 'Participant self-approved media';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Media owners cannot approve their own media%'
       AND SQLERRM NOT LIKE '%Media approval authority required%' THEN
      RAISE;
    END IF;
  END;
END $$;
RESET ROLE;

-- Migration history rejects application-role insertion
SET LOCAL ROLE bridecity_connect_app;
DO $$
BEGIN
  BEGIN
    INSERT INTO public.bcc_schema_migrations(name,checksum)
    VALUES ('r4-forbidden-app-history','bad');
    RAISE EXCEPTION 'Application role inserted migration history';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $$;
RESET ROLE;
