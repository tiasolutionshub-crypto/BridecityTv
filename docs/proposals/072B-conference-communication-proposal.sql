-- BCC-V2-DEV-072B proposal - SUPERSEDED PRIVATE-MESSAGE SECTIONS.
-- Bride City must not retain private chat content. This file is not a
-- correction to the private-message design and must not be applied.
-- A later owner-authorized corrective migration will retain public group
-- message history for 30 days, call-history metadata for 30 days, and
-- voting/judging data under the approved retention and privacy rules.
-- Private encrypted chats and private call media require end-device
-- key management and transient server signalling only.
-- DO NOT APPLY until schema/retention approval and a separately authorized
-- migration window. This file is not an application migration and has not
-- been run against the development database.
--
-- Assumed existing catalog objects:
--   public.conference_rooms(id uuid)
--   public.conference_admissions(id uuid, room_id uuid)
--   public.programmes(moderator_id uuid)
--   public.platform_roles(user_id uuid, role text, revoked_at timestamptz)
--
-- Catalog inspection of bridecity_connect_v2_dev confirmed that existing
-- conference tables are owned by postgres, RLS is disabled, and the backend
-- role is bridecity_connect_app. This proposal grants that role only the
-- table operations required below; it does not change existing grants.
--
-- The approved permission matrix uses either an admitted participant identity
-- (admission ID, plus user ID when applicable) or the authenticated programme
-- moderator's user ID. Before applying, deploy the backend transaction wrapper
-- that sets bcc.conference_admission_id and bcc.conference_user_id with SET
-- LOCAL after validating the session and admission. Without that wrapper, RLS
-- intentionally denies access. This proposal has not been applied.
-- Admission roles remain moderator/speaker/participant/observer. New
-- participant capabilities are represented by explicit permission overrides,
-- not new platform roles or changes to the legacy admission-role constraint.

BEGIN;

-- PostgreSQL requires a unique key matching the composite room-scoped
-- references below. This is logically redundant with admission.id being a PK,
-- but makes cross-room references impossible at the constraint layer.
CREATE UNIQUE INDEX conference_admissions_id_room_072b_uq
  ON public.conference_admissions (id, room_id);

CREATE TABLE public.conference_permission_overrides (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL
    REFERENCES public.conference_rooms (id) ON DELETE CASCADE,
  admission_id uuid,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  granted_by_user_id uuid NOT NULL
    REFERENCES public.users (id) ON DELETE RESTRICT,
  visibility text
    CHECK (visibility IS NULL OR visibility IN ('visible', 'invisible')),
  can_view_presence boolean,
  can_publish_audio boolean,
  can_publish_video boolean,
  can_share_screen boolean,
  can_subscribe_media boolean,
  can_read_group_messages boolean,
  can_send_group_messages boolean,
  can_call boolean,
  can_vote boolean,
  can_judge boolean,
  can_manage_interactions boolean,
  can_manage_permissions boolean,
  can_remove_participants boolean,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT conference_permission_overrides_principal_ck CHECK (
    (admission_id IS NOT NULL AND user_id IS NULL)
    OR
    (admission_id IS NULL AND user_id IS NOT NULL)
  ),
  CONSTRAINT conference_permission_overrides_admission_room_fk
    FOREIGN KEY (admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX conference_permission_overrides_active_admission_uq
  ON public.conference_permission_overrides (room_id, admission_id)
  WHERE revoked_at IS NULL AND admission_id IS NOT NULL;

CREATE UNIQUE INDEX conference_permission_overrides_active_user_uq
  ON public.conference_permission_overrides (room_id, user_id)
  WHERE revoked_at IS NULL AND user_id IS NOT NULL;

CREATE TABLE public.conference_messages (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL
    REFERENCES public.conference_rooms (id) ON DELETE CASCADE,
  sender_admission_id uuid,
  sender_user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  message_scope text NOT NULL DEFAULT 'group'
    CHECK (message_scope = 'group'),
  body text NOT NULL
    CHECK (char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_at timestamptz,
  expires_at timestamptz,
  deleted_at timestamptz,
  CONSTRAINT conference_messages_sender_identity_ck CHECK (
    (sender_admission_id IS NOT NULL AND sender_user_id IS NULL)
    OR
    (sender_admission_id IS NULL AND sender_user_id IS NOT NULL)
  ),
  CONSTRAINT conference_messages_sender_room_fk
    FOREIGN KEY (sender_admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE
);

CREATE INDEX conference_messages_group_history_idx
  ON public.conference_messages (room_id, created_at, id)
  WHERE message_scope = 'group' AND deleted_at IS NULL;

CREATE INDEX conference_messages_expiry_idx
  ON public.conference_messages (expires_at)
  WHERE expires_at IS NOT NULL;

CREATE TABLE public.conference_call_sessions (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL
    REFERENCES public.conference_rooms (id) ON DELETE CASCADE,
  caller_admission_id uuid,
  caller_user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  callee_admission_id uuid,
  callee_user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  media_mode text NOT NULL
    CHECK (media_mode IN ('audio', 'video')),
  status text NOT NULL DEFAULT 'ringing'
    CHECK (status IN (
      'ringing', 'accepted', 'rejected', 'ended', 'expired', 'cancelled'
    )),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at timestamptz,
  expires_at timestamptz NOT NULL,
  retention_until timestamptz,
  CONSTRAINT conference_call_sessions_distinct_participants_ck
    CHECK (
      (
        (caller_admission_id IS NOT NULL AND caller_user_id IS NULL)
        OR
        (caller_admission_id IS NULL AND caller_user_id IS NOT NULL)
      )
      AND
      (
        (callee_admission_id IS NOT NULL AND callee_user_id IS NULL)
        OR
        (callee_admission_id IS NULL AND callee_user_id IS NOT NULL)
      )
      AND
      CASE
        WHEN caller_admission_id IS NOT NULL
          THEN 'admission:' || caller_admission_id::text
        ELSE 'user:' || caller_user_id::text
      END
      <>
      CASE
        WHEN callee_admission_id IS NOT NULL
          THEN 'admission:' || callee_admission_id::text
        ELSE 'user:' || callee_user_id::text
      END
    ),
  CONSTRAINT conference_call_sessions_caller_room_fk
    FOREIGN KEY (caller_admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_call_sessions_callee_room_fk
    FOREIGN KEY (callee_admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_call_sessions_terminal_time_ck CHECK (
    (status = 'ringing' AND answered_at IS NULL AND ended_at IS NULL)
    OR
    (status = 'accepted' AND answered_at IS NOT NULL AND ended_at IS NULL)
    OR
    (status IN ('rejected', 'ended', 'expired', 'cancelled')
      AND ended_at IS NOT NULL)
  )
);

CREATE INDEX conference_call_sessions_participant_idx
  ON public.conference_call_sessions
    (room_id, caller_admission_id, caller_user_id,
     callee_admission_id, callee_user_id, created_at DESC);

CREATE INDEX conference_call_sessions_active_expiry_idx
  ON public.conference_call_sessions (expires_at)
  WHERE status IN ('ringing', 'accepted');

CREATE UNIQUE INDEX conference_call_sessions_active_pair_uq
  ON public.conference_call_sessions (
    room_id,
    LEAST(
      COALESCE(
        'admission:' || caller_admission_id::text,
        'user:' || caller_user_id::text
      ),
      COALESCE(
        'admission:' || callee_admission_id::text,
        'user:' || callee_user_id::text
      )
    ),
    GREATEST(
      COALESCE(
        'admission:' || caller_admission_id::text,
        'user:' || caller_user_id::text
      ),
      COALESCE(
        'admission:' || callee_admission_id::text,
        'user:' || callee_user_id::text
      )
    )
  )
  WHERE status IN ('ringing', 'accepted');

CREATE INDEX conference_call_sessions_retention_idx
  ON public.conference_call_sessions (retention_until)
  WHERE retention_until IS NOT NULL;

CREATE TABLE public.conference_interactions (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL
    REFERENCES public.conference_rooms (id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL
    REFERENCES public.users (id) ON DELETE RESTRICT,
  interaction_kind text NOT NULL
    CHECK (interaction_kind IN ('vote', 'judging')),
  response_mode text NOT NULL
    CHECK (response_mode IN ('single_choice', 'multiple_choice', 'score')),
  anonymity_mode text NOT NULL DEFAULT 'named'
    CHECK (anonymity_mode IN ('named', 'anonymous')),
  result_visibility text NOT NULL DEFAULT 'hidden'
    CHECK (result_visibility IN (
      'hidden', 'after_close', 'after_publish', 'public'
    )),
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'open', 'closed', 'published', 'cancelled')),
  title text NOT NULL
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 200),
  instructions text
    CHECK (instructions IS NULL OR char_length(instructions) <= 4000),
  maximum_selections integer,
  opens_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  retention_until timestamptz,
  CONSTRAINT conference_interactions_mode_kind_ck CHECK (
    (interaction_kind = 'vote'
      AND response_mode IN ('single_choice', 'multiple_choice'))
    OR
    (interaction_kind = 'judging' AND response_mode = 'score')
  ),
  CONSTRAINT conference_interactions_selection_limit_ck CHECK (
    (response_mode = 'single_choice' AND maximum_selections = 1)
    OR
    (
      response_mode = 'multiple_choice'
      AND maximum_selections IS NOT NULL
      AND maximum_selections >= 1
    )
    OR
    (response_mode = 'score' AND maximum_selections IS NULL)
  ),
  CONSTRAINT conference_interactions_window_ck CHECK (
    closes_at IS NULL OR opens_at IS NULL OR closes_at > opens_at
  )
);

CREATE UNIQUE INDEX conference_interactions_id_room_uq
  ON public.conference_interactions (id, room_id);

CREATE INDEX conference_interactions_room_status_idx
  ON public.conference_interactions (room_id, status, opens_at, closes_at);

CREATE INDEX conference_interactions_retention_idx
  ON public.conference_interactions (retention_until)
  WHERE retention_until IS NOT NULL;

CREATE TABLE public.conference_interaction_eligibility (
  id uuid PRIMARY KEY,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  admission_id uuid,
  user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  granted_by_user_id uuid NOT NULL
    REFERENCES public.users (id) ON DELETE RESTRICT,
  eligible_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  consumed_at timestamptz,
  CONSTRAINT conference_interaction_eligibility_timestamps_ck CHECK (
    (revoked_at IS NULL OR revoked_at >= eligible_at)
    AND
    (consumed_at IS NULL OR consumed_at >= eligible_at)
  ),
  CONSTRAINT conference_interaction_eligibility_principal_ck CHECK (
    (admission_id IS NOT NULL AND user_id IS NULL)
    OR
    (admission_id IS NULL AND user_id IS NOT NULL)
  ),
  CONSTRAINT conference_interaction_eligibility_interaction_room_fk
    FOREIGN KEY (interaction_id, room_id)
    REFERENCES public.conference_interactions (id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_interaction_eligibility_admission_room_fk
    FOREIGN KEY (admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX conference_interaction_eligibility_active_admission_uq
  ON public.conference_interaction_eligibility
    (interaction_id, admission_id)
  WHERE revoked_at IS NULL AND admission_id IS NOT NULL;

CREATE UNIQUE INDEX conference_interaction_eligibility_active_user_uq
  ON public.conference_interaction_eligibility
    (interaction_id, user_id)
  WHERE revoked_at IS NULL AND user_id IS NOT NULL;

CREATE TABLE public.conference_interaction_options (
  id uuid PRIMARY KEY,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  label text NOT NULL
    CHECK (char_length(btrim(label)) BETWEEN 1 AND 500),
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (interaction_id, sort_order),
  CONSTRAINT conference_interaction_options_interaction_room_fk
    FOREIGN KEY (interaction_id, room_id)
    REFERENCES public.conference_interactions (id, room_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX conference_interaction_options_id_scope_uq
  ON public.conference_interaction_options (id, interaction_id, room_id);

CREATE TABLE public.conference_judging_criteria (
  id uuid PRIMARY KEY,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  label text NOT NULL
    CHECK (char_length(btrim(label)) BETWEEN 1 AND 300),
  description text
    CHECK (description IS NULL OR char_length(description) <= 2000),
  minimum_score numeric(7, 2) NOT NULL DEFAULT 0,
  maximum_score numeric(7, 2) NOT NULL,
  weight numeric(7, 4) NOT NULL DEFAULT 1
    CHECK (weight > 0),
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  UNIQUE (interaction_id, sort_order),
  CONSTRAINT conference_judging_criteria_score_range_ck
    CHECK (maximum_score > minimum_score),
  CONSTRAINT conference_judging_criteria_interaction_room_fk
    FOREIGN KEY (interaction_id, room_id)
    REFERENCES public.conference_interactions (id, room_id)
    ON DELETE CASCADE
);

CREATE UNIQUE INDEX conference_judging_criteria_id_scope_uq
  ON public.conference_judging_criteria (id, interaction_id, room_id);

CREATE TABLE public.conference_interaction_responses (
  id uuid PRIMARY KEY,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  respondent_admission_id uuid,
  respondent_user_id uuid REFERENCES public.users (id) ON DELETE CASCADE,
  anonymous_receipt_hash bytea,
  response_payload jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(response_payload) = 'object'),
  submitted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conference_interaction_responses_identity_ck CHECK (
    (
      respondent_admission_id IS NOT NULL
      AND respondent_user_id IS NULL
      AND anonymous_receipt_hash IS NULL
    )
    OR
    (
      respondent_admission_id IS NULL
      AND respondent_user_id IS NOT NULL
      AND anonymous_receipt_hash IS NULL
    )
    OR
    (respondent_admission_id IS NULL
      AND respondent_user_id IS NULL
      AND anonymous_receipt_hash IS NOT NULL
      AND octet_length(anonymous_receipt_hash) = 32)
  ),
  CONSTRAINT conference_interaction_responses_interaction_room_fk
    FOREIGN KEY (interaction_id, room_id)
    REFERENCES public.conference_interactions (id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_interaction_responses_respondent_room_fk
    FOREIGN KEY (respondent_admission_id, room_id)
    REFERENCES public.conference_admissions (id, room_id)
    ON DELETE CASCADE,
  UNIQUE (id, interaction_id, room_id)
);

CREATE UNIQUE INDEX conference_interaction_responses_admission_once_uq
  ON public.conference_interaction_responses
    (interaction_id, respondent_admission_id)
  WHERE respondent_admission_id IS NOT NULL;

CREATE UNIQUE INDEX conference_interaction_responses_user_once_uq
  ON public.conference_interaction_responses
    (interaction_id, respondent_user_id)
  WHERE respondent_user_id IS NOT NULL;

CREATE UNIQUE INDEX conference_interaction_responses_anonymous_once_uq
  ON public.conference_interaction_responses
    (interaction_id, anonymous_receipt_hash)
  WHERE anonymous_receipt_hash IS NOT NULL;

CREATE INDEX conference_interaction_responses_results_idx
  ON public.conference_interaction_responses
    (interaction_id, submitted_at, id);

CREATE TABLE public.conference_interaction_selections (
  response_id uuid NOT NULL,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  option_id uuid NOT NULL,
  PRIMARY KEY (response_id, option_id),
  CONSTRAINT conference_interaction_selections_response_scope_fk
    FOREIGN KEY (response_id, interaction_id, room_id)
    REFERENCES public.conference_interaction_responses
      (id, interaction_id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_interaction_selections_option_scope_fk
    FOREIGN KEY (option_id, interaction_id, room_id)
    REFERENCES public.conference_interaction_options
      (id, interaction_id, room_id)
    ON DELETE CASCADE
);

CREATE INDEX conference_interaction_selections_option_idx
  ON public.conference_interaction_selections (interaction_id, option_id);

CREATE TABLE public.conference_interaction_scores (
  response_id uuid NOT NULL,
  interaction_id uuid NOT NULL,
  room_id uuid NOT NULL,
  criterion_id uuid NOT NULL,
  score numeric(7, 2) NOT NULL,
  PRIMARY KEY (response_id, criterion_id),
  CONSTRAINT conference_interaction_scores_response_scope_fk
    FOREIGN KEY (response_id, interaction_id, room_id)
    REFERENCES public.conference_interaction_responses
      (id, interaction_id, room_id)
    ON DELETE CASCADE,
  CONSTRAINT conference_interaction_scores_criterion_scope_fk
    FOREIGN KEY (criterion_id, interaction_id, room_id)
    REFERENCES public.conference_judging_criteria
      (id, interaction_id, room_id)
    ON DELETE CASCADE
);

CREATE INDEX conference_interaction_scores_criterion_idx
  ON public.conference_interaction_scores
    (interaction_id, criterion_id, score);

CREATE FUNCTION public.bcc_072b_validate_interaction_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
    OR NEW.interaction_kind IS DISTINCT FROM OLD.interaction_kind
    OR NEW.response_mode IS DISTINCT FROM OLD.response_mode
    OR NEW.maximum_selections IS DISTINCT FROM OLD.maximum_selections
  ) THEN
    RAISE EXCEPTION 'Interaction identity and response mode are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status <> OLD.status THEN
    IF NOT (
      (OLD.status = 'draft' AND NEW.status IN ('open', 'cancelled'))
      OR
      (OLD.status = 'open' AND NEW.status IN ('closed', 'cancelled'))
      OR
      (OLD.status = 'closed' AND NEW.status IN ('published', 'cancelled'))
    ) THEN
      RAISE EXCEPTION 'Invalid conference interaction status transition'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.status = 'open'
     AND (TG_OP = 'INSERT' OR OLD.status <> 'open')
     AND (
       NEW.opens_at IS NULL
       OR NEW.closes_at IS NULL
       OR NEW.opens_at > now()
       OR NEW.closes_at <= now()
     ) THEN
    RAISE EXCEPTION 'Interaction opening window is invalid'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_interactions_status_transition_trg
  BEFORE INSERT OR UPDATE OF status, opens_at, closes_at
  ON public.conference_interactions
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_interaction_transition();

CREATE FUNCTION public.bcc_072b_validate_response_submission()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  interaction public.conference_interactions%ROWTYPE;
  eligibility_id uuid;
BEGIN
  SELECT *
  INTO interaction
  FROM public.conference_interactions
  WHERE id = NEW.interaction_id
    AND room_id = NEW.room_id
  FOR UPDATE;

  IF interaction.status <> 'open'
     OR (interaction.opens_at IS NOT NULL AND interaction.opens_at > now())
     OR (interaction.closes_at IS NOT NULL AND interaction.closes_at <= now()) THEN
    RAISE EXCEPTION 'Interaction is not accepting responses'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.respondent_admission_id IS NOT NULL THEN
    UPDATE public.conference_interaction_eligibility
    SET consumed_at = now()
    WHERE interaction_id = NEW.interaction_id
      AND room_id = NEW.room_id
      AND admission_id = NEW.respondent_admission_id
      AND revoked_at IS NULL
      AND eligible_at <= now()
      AND consumed_at IS NULL
    RETURNING id INTO eligibility_id;
  ELSIF NEW.respondent_user_id IS NOT NULL THEN
    UPDATE public.conference_interaction_eligibility
    SET consumed_at = now()
    WHERE interaction_id = NEW.interaction_id
      AND room_id = NEW.room_id
      AND user_id = NEW.respondent_user_id
      AND revoked_at IS NULL
      AND eligible_at <= now()
      AND consumed_at IS NULL
    RETURNING id INTO eligibility_id;
  ELSIF current_setting(
    'bcc.validated_anonymous_interaction_id', true
  ) IS DISTINCT FROM NEW.interaction_id::text THEN
    RAISE EXCEPTION 'Anonymous eligibility must be verified by the backend'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF NEW.anonymous_receipt_hash IS NULL AND eligibility_id IS NULL THEN
    RAISE EXCEPTION 'Active unconsumed eligibility is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_interaction_response_submission_trg
  BEFORE INSERT ON public.conference_interaction_responses
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_response_submission();

CREATE FUNCTION public.bcc_072b_validate_response_contents()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  response_row public.conference_interaction_responses%ROWTYPE;
  interaction public.conference_interactions%ROWTYPE;
  selection_count bigint;
  score_count bigint;
  criteria_count bigint;
BEGIN
  SELECT *
  INTO response_row
  FROM public.conference_interaction_responses
  WHERE id = NEW.id;

  SELECT *
  INTO interaction
  FROM public.conference_interactions
  WHERE id = response_row.interaction_id
    AND room_id = response_row.room_id;

  IF interaction.interaction_kind = 'vote' THEN
    SELECT count(*) INTO selection_count
    FROM public.conference_interaction_selections
    WHERE response_id = response_row.id;

    IF selection_count = 0
       OR (
         interaction.response_mode = 'single_choice'
         AND selection_count <> 1
       )
       OR (
         interaction.response_mode = 'multiple_choice'
         AND selection_count > interaction.maximum_selections
       ) THEN
      RAISE EXCEPTION 'Vote selection count is invalid'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT count(*) INTO criteria_count
    FROM public.conference_judging_criteria
    WHERE interaction_id = interaction.id
      AND room_id = interaction.room_id;

    SELECT count(*) INTO score_count
    FROM public.conference_interaction_scores
    WHERE response_id = response_row.id;

    IF criteria_count = 0 OR score_count <> criteria_count THEN
      RAISE EXCEPTION 'A score for every judging criterion is required'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER conference_interaction_response_contents_ctrg
  AFTER INSERT ON public.conference_interaction_responses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_response_contents();

CREATE FUNCTION public.bcc_072b_validate_judging_score()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  criterion public.conference_judging_criteria%ROWTYPE;
BEGIN
  SELECT *
  INTO criterion
  FROM public.conference_judging_criteria
  WHERE id = NEW.criterion_id
    AND interaction_id = NEW.interaction_id
    AND room_id = NEW.room_id;

  IF NEW.score < criterion.minimum_score
     OR NEW.score > criterion.maximum_score THEN
    RAISE EXCEPTION 'Judging score is outside the criterion range'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_interaction_score_range_trg
  BEFORE INSERT OR UPDATE ON public.conference_interaction_scores
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_judging_score();

CREATE FUNCTION public.bcc_072b_validate_call_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.status <> OLD.status THEN
    IF NOT (
      (OLD.status = 'ringing'
        AND NEW.status IN ('accepted', 'rejected', 'expired', 'cancelled'))
      OR
      (OLD.status = 'accepted' AND NEW.status = 'ended')
    ) THEN
      RAISE EXCEPTION 'Invalid conference call status transition'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF NEW.status = 'ringing' AND NEW.expires_at <= now() THEN
    RAISE EXCEPTION 'A ringing call must expire in the future'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_call_sessions_status_transition_trg
  BEFORE INSERT OR UPDATE OF status, expires_at
  ON public.conference_call_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_call_transition();

CREATE FUNCTION public.bcc_072b_prevent_busy_calls()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  participant_keys text[];
  participant_key text;
  has_active_call boolean;
BEGIN
  IF NEW.status NOT IN ('ringing', 'accepted') THEN
    RETURN NEW;
  END IF;

  participant_keys := ARRAY[
    COALESCE(
      'admission:' || NEW.caller_admission_id::text,
      'user:' || NEW.caller_user_id::text
    ),
    COALESCE(
      'admission:' || NEW.callee_admission_id::text,
      'user:' || NEW.callee_user_id::text
    )
  ];

  FOR participant_key IN
    SELECT actor.participant_key
    FROM unnest(participant_keys) AS actor(participant_key)
    ORDER BY actor.participant_key
  LOOP
    PERFORM pg_advisory_xact_lock(
      hashtextextended(NEW.room_id::text || ':' || participant_key, 0)
    );
  END LOOP;

  SELECT EXISTS (
    SELECT 1
    FROM public.conference_call_sessions AS active_call
    WHERE active_call.room_id = NEW.room_id
      AND active_call.id <> NEW.id
      AND active_call.status IN ('ringing', 'accepted')
      AND (
        COALESCE(
          'admission:' || active_call.caller_admission_id::text,
          'user:' || active_call.caller_user_id::text
        ) = ANY(participant_keys)
        OR
        COALESCE(
          'admission:' || active_call.callee_admission_id::text,
          'user:' || active_call.callee_user_id::text
        ) = ANY(participant_keys)
      )
  )
  INTO has_active_call;

  IF has_active_call THEN
    RAISE EXCEPTION 'A call participant is already busy'
      USING ERRCODE = 'unique_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_call_sessions_busy_trg
  BEFORE INSERT OR UPDATE OF status
  ON public.conference_call_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_prevent_busy_calls();

CREATE FUNCTION public.bcc_072b_validate_message_read_receipt()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.room_id IS DISTINCT FROM OLD.room_id
     OR NEW.sender_admission_id IS DISTINCT FROM OLD.sender_admission_id
     OR NEW.sender_user_id IS DISTINCT FROM OLD.sender_user_id
     OR NEW.message_scope IS DISTINCT FROM OLD.message_scope
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.edited_at IS DISTINCT FROM OLD.edited_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    RAISE EXCEPTION 'Public group messages are immutable'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_messages_read_receipt_trg
  BEFORE UPDATE ON public.conference_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_validate_message_read_receipt();

CREATE FUNCTION public.bcc_072b_current_admission_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(
    current_setting('bcc.conference_admission_id', true), ''
  )::uuid
$$;

CREATE FUNCTION public.bcc_072b_current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(
    current_setting('bcc.conference_user_id', true), ''
  )::uuid
$$;

CREATE FUNCTION public.bcc_072b_is_admitted(
  target_room_id uuid,
  target_admission_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conference_admissions AS ca
    WHERE ca.id = target_admission_id
      AND ca.room_id = target_room_id
      AND ca.status = 'admitted'
  )
$$;

CREATE FUNCTION public.bcc_072b_is_room_moderator(
  target_room_id uuid,
  target_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conference_rooms AS cr
    JOIN public.programmes AS p
      ON p.id = cr.programme_id
    JOIN public.users AS u
      ON u.id = p.moderator_id
    JOIN public.platform_roles AS pr
      ON pr.user_id = u.id
    WHERE cr.id = target_room_id
      AND p.status = 'published'
      AND p.moderator_id = target_user_id
      AND u.status = 'active'
      AND u.email_verified_at IS NOT NULL
      AND pr.role = 'approved_moderator'
      AND pr.revoked_at IS NULL
  )
$$;

CREATE FUNCTION public.bcc_072b_has_permission(
  target_room_id uuid,
  target_admission_id uuid,
  target_user_id uuid,
  permission_name text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
DECLARE
  granted boolean;
BEGIN
  IF target_admission_id IS NOT NULL THEN
    IF NOT public.bcc_072b_is_admitted(
      target_room_id, target_admission_id
    ) THEN
      RETURN false;
    END IF;

    SELECT CASE permission_name
      WHEN 'can_view_presence' THEN po.can_view_presence
      WHEN 'can_publish_audio' THEN po.can_publish_audio
      WHEN 'can_publish_video' THEN po.can_publish_video
      WHEN 'can_share_screen' THEN po.can_share_screen
      WHEN 'can_subscribe_media' THEN po.can_subscribe_media
      WHEN 'can_read_group_messages' THEN po.can_read_group_messages
      WHEN 'can_send_group_messages' THEN po.can_send_group_messages
      WHEN 'can_call' THEN po.can_call
      WHEN 'can_vote' THEN po.can_vote
      WHEN 'can_judge' THEN po.can_judge
      WHEN 'can_manage_interactions' THEN po.can_manage_interactions
      WHEN 'can_manage_permissions' THEN po.can_manage_permissions
      WHEN 'can_remove_participants' THEN po.can_remove_participants
      ELSE false
    END
    INTO granted
    FROM public.conference_permission_overrides AS po
    WHERE po.room_id = target_room_id
      AND po.admission_id = target_admission_id
      AND po.revoked_at IS NULL
    LIMIT 1;
  ELSIF target_user_id IS NOT NULL
        AND public.bcc_072b_is_room_moderator(
          target_room_id, target_user_id
        ) THEN
    SELECT CASE permission_name
      WHEN 'can_view_presence' THEN po.can_view_presence
      WHEN 'can_publish_audio' THEN po.can_publish_audio
      WHEN 'can_publish_video' THEN po.can_publish_video
      WHEN 'can_share_screen' THEN po.can_share_screen
      WHEN 'can_subscribe_media' THEN po.can_subscribe_media
      WHEN 'can_read_group_messages' THEN po.can_read_group_messages
      WHEN 'can_send_group_messages' THEN po.can_send_group_messages
      WHEN 'can_call' THEN po.can_call
      WHEN 'can_vote' THEN po.can_vote
      WHEN 'can_judge' THEN po.can_judge
      WHEN 'can_manage_interactions' THEN po.can_manage_interactions
      WHEN 'can_manage_permissions' THEN po.can_manage_permissions
      WHEN 'can_remove_participants' THEN po.can_remove_participants
      ELSE false
    END
    INTO granted
    FROM public.conference_permission_overrides AS po
    WHERE po.room_id = target_room_id
      AND po.user_id = target_user_id
      AND po.revoked_at IS NULL
    LIMIT 1;
  ELSE
    RETURN false;
  END IF;

  IF permission_name IN (
    'can_manage_interactions',
    'can_manage_permissions',
    'can_remove_participants'
  ) AND (
    target_user_id IS NULL
    OR NOT public.bcc_072b_is_room_moderator(
      target_room_id, target_user_id
    )
  ) THEN
    RETURN false;
  END IF;

  IF target_admission_id IS NOT NULL
     AND permission_name IN (
       'can_publish_audio',
       'can_publish_video',
       'can_share_screen'
     )
     AND EXISTS (
       SELECT 1
       FROM public.conference_admissions AS ca
       WHERE ca.id = target_admission_id
         AND ca.room_id = target_room_id
         AND ca.role = 'observer'
     ) THEN
    RETURN false;
  END IF;

  RETURN COALESCE(granted, false);
END;
$$;

CREATE FUNCTION public.bcc_072b_current_has_permission(
  target_room_id uuid,
  permission_name text
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT public.bcc_072b_has_permission(
    target_room_id,
    public.bcc_072b_current_admission_id(),
    public.bcc_072b_current_user_id(),
    permission_name
  )
$$;

CREATE FUNCTION public.bcc_072b_is_current_room_actor(
  target_room_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    (
      public.bcc_072b_current_admission_id() IS NOT NULL
      AND public.bcc_072b_is_admitted(
        target_room_id,
        public.bcc_072b_current_admission_id()
      )
    )
    OR
    (
      public.bcc_072b_current_admission_id() IS NULL
      AND public.bcc_072b_current_user_id() IS NOT NULL
      AND public.bcc_072b_is_room_moderator(
        target_room_id,
        public.bcc_072b_current_user_id()
      )
    )
$$;

CREATE FUNCTION public.bcc_072b_is_eligible(
  target_interaction_id uuid,
  target_room_id uuid,
  target_admission_id uuid,
  target_user_id uuid,
  require_unconsumed boolean
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conference_interaction_eligibility AS e
    WHERE e.interaction_id = target_interaction_id
      AND e.room_id = target_room_id
      AND e.revoked_at IS NULL
      AND e.eligible_at <= now()
      AND (
        (target_admission_id IS NOT NULL
          AND e.admission_id = target_admission_id)
        OR
        (target_user_id IS NOT NULL
          AND e.user_id = target_user_id)
      )
      AND (
        NOT require_unconsumed
        OR e.consumed_at IS NULL
      )
  )
$$;

CREATE FUNCTION public.bcc_072b_can_view_interaction(
  target_interaction_id uuid,
  target_room_id uuid,
  interaction_kind text
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    public.bcc_072b_current_has_permission(
      target_room_id, 'can_manage_interactions'
    )
    OR
    (
      public.bcc_072b_is_current_room_actor(target_room_id)
      AND public.bcc_072b_is_eligible(
        target_interaction_id,
        target_room_id,
        public.bcc_072b_current_admission_id(),
        public.bcc_072b_current_user_id(),
        false
      )
      AND public.bcc_072b_current_has_permission(
        target_room_id,
        CASE interaction_kind
          WHEN 'vote' THEN 'can_vote'
          ELSE 'can_judge'
        END
      )
    )
$$;

CREATE FUNCTION public.bcc_072b_seed_moderator_permissions(
  target_programme_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
DECLARE
  moderator_user_id uuid;
BEGIN
  SELECT p.moderator_id
  INTO moderator_user_id
  FROM public.programmes AS p
  JOIN public.users AS u
    ON u.id = p.moderator_id
  JOIN public.platform_roles AS pr
    ON pr.user_id = u.id
  WHERE p.id = target_programme_id
    AND p.status = 'published'
    AND u.status = 'active'
    AND u.email_verified_at IS NOT NULL
    AND pr.role = 'approved_moderator'
    AND pr.revoked_at IS NULL
  LIMIT 1;

  IF moderator_user_id IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.conference_permission_overrides (
    id,
    room_id,
    user_id,
    granted_by_user_id,
    visibility,
    can_view_presence,
    can_manage_interactions,
    can_manage_permissions,
    can_remove_participants
  )
  SELECT
    gen_random_uuid(),
    cr.id,
    moderator_user_id,
    moderator_user_id,
    'visible',
    true,
    true,
    true,
    true
  FROM public.conference_rooms AS cr
  WHERE cr.programme_id = target_programme_id
  ON CONFLICT (room_id, user_id)
    WHERE revoked_at IS NULL AND user_id IS NOT NULL
  DO NOTHING;
END;
$$;

CREATE FUNCTION public.bcc_072b_seed_permissions_for_new_room()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
BEGIN
  PERFORM public.bcc_072b_seed_moderator_permissions(NEW.programme_id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER conference_rooms_seed_moderator_permissions_trg
  AFTER INSERT ON public.conference_rooms
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_seed_permissions_for_new_room();

CREATE FUNCTION public.bcc_072b_sync_moderator_permissions_for_programme()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       OLD.moderator_id IS DISTINCT FROM NEW.moderator_id
       OR NEW.status <> 'published'
     ) THEN
    UPDATE public.conference_permission_overrides AS po
    SET revoked_at = now(),
        updated_at = now()
    FROM public.conference_rooms AS cr
    WHERE cr.programme_id = NEW.id
      AND po.room_id = cr.id
      AND po.user_id = OLD.moderator_id
      AND po.revoked_at IS NULL
      AND po.can_manage_permissions IS TRUE;
  END IF;

  PERFORM public.bcc_072b_seed_moderator_permissions(NEW.id);
  RETURN NEW;
END;
$$;

CREATE TRIGGER programmes_sync_moderator_permissions_trg
  AFTER INSERT OR UPDATE OF moderator_id, status
  ON public.programmes
  FOR EACH ROW
  EXECUTE FUNCTION public.bcc_072b_sync_moderator_permissions_for_programme();

INSERT INTO public.conference_permission_overrides (
  id,
  room_id,
  user_id,
  granted_by_user_id,
  visibility,
  can_view_presence,
  can_manage_interactions,
  can_manage_permissions,
  can_remove_participants
)
SELECT
  gen_random_uuid(),
  cr.id,
  p.moderator_id,
  p.moderator_id,
  'visible',
  true,
  true,
  true,
  true
FROM public.conference_rooms AS cr
JOIN public.programmes AS p
  ON p.id = cr.programme_id
JOIN public.users AS u
  ON u.id = p.moderator_id
JOIN public.platform_roles AS pr
  ON pr.user_id = u.id
WHERE p.status = 'published'
  AND u.status = 'active'
  AND u.email_verified_at IS NOT NULL
  AND pr.role = 'approved_moderator'
  AND pr.revoked_at IS NULL
ON CONFLICT (room_id, user_id)
  WHERE revoked_at IS NULL AND user_id IS NOT NULL
DO NOTHING;

CREATE FUNCTION public.bcc_072b_is_invisible_observer(
  target_room_id uuid,
  target_admission_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conference_admissions AS ca
    JOIN public.conference_permission_overrides AS po
      ON po.room_id = ca.room_id
     AND po.admission_id = ca.id
     AND po.revoked_at IS NULL
    WHERE ca.id = target_admission_id
      AND ca.room_id = target_room_id
      AND ca.role = 'observer'
      AND ca.status = 'admitted'
      AND po.visibility = 'invisible'
  )
$$;

CREATE FUNCTION public.bcc_072b_can_view_actor(
  target_room_id uuid,
  target_admission_id uuid,
  target_user_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $$
  SELECT
    public.bcc_072b_is_current_room_actor(target_room_id)
    AND public.bcc_072b_current_has_permission(
      target_room_id, 'can_view_presence'
    )
    AND (
      (
        target_admission_id IS NOT NULL
        AND public.bcc_072b_is_admitted(
          target_room_id, target_admission_id
        )
        AND (
          NOT public.bcc_072b_is_invisible_observer(
            target_room_id, target_admission_id
          )
          OR
          (
            public.bcc_072b_current_user_id() IS NOT NULL
            AND public.bcc_072b_is_room_moderator(
              target_room_id,
              public.bcc_072b_current_user_id()
            )
          )
        )
      )
      OR
      (
        target_user_id IS NOT NULL
        AND public.bcc_072b_is_room_moderator(
          target_room_id, target_user_id
        )
      )
    )
$$;

CREATE FUNCTION public.bcc_072b_can_access_response(
  target_response_id uuid,
  target_room_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conference_interaction_responses AS r
    JOIN public.conference_interactions AS i
      ON i.id = r.interaction_id
     AND i.room_id = r.room_id
    WHERE r.id = target_response_id
      AND r.room_id = target_room_id
      AND (
        (
          r.anonymous_receipt_hash IS NULL
          AND (
            r.respondent_admission_id =
              public.bcc_072b_current_admission_id()
            OR
            r.respondent_user_id = public.bcc_072b_current_user_id()
            OR
            (
              i.anonymity_mode = 'named'
              AND public.bcc_072b_current_has_permission(
                target_room_id, 'can_manage_interactions'
              )
            )
          )
        )
        OR
        (
          r.anonymous_receipt_hash IS NOT NULL
          AND current_setting(
            'bcc.validated_anonymous_response_id', true
          ) = r.id::text
        )
      )
  )
$$;

ALTER TABLE public.conference_permission_overrides
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_permission_overrides
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_messages
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_messages
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_call_sessions
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_call_sessions
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interactions
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interactions
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_eligibility
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_eligibility
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_options
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_options
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_judging_criteria
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_judging_criteria
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_responses
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_responses
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_selections
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_selections
  FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_scores
  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_scores
  FORCE ROW LEVEL SECURITY;

CREATE POLICY conference_permission_overrides_select
  ON public.conference_permission_overrides
  FOR SELECT
  USING (
    (
      admission_id = public.bcc_072b_current_admission_id()
      AND public.bcc_072b_is_admitted(room_id, admission_id)
    )
    OR
    (
      user_id = public.bcc_072b_current_user_id()
      AND public.bcc_072b_is_room_moderator(room_id, user_id)
    )
    OR
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_permissions'
    )
  );

CREATE POLICY conference_permission_overrides_insert
  ON public.conference_permission_overrides
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_permissions'
    )
    AND granted_by_user_id = public.bcc_072b_current_user_id()
    AND (
      user_id IS NULL
      OR public.bcc_072b_is_room_moderator(room_id, user_id)
    )
  );

CREATE POLICY conference_permission_overrides_update
  ON public.conference_permission_overrides
  FOR UPDATE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_permissions'
    )
  )
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_permissions'
    )
    AND granted_by_user_id = public.bcc_072b_current_user_id()
    AND (
      user_id IS NULL
      OR public.bcc_072b_is_room_moderator(room_id, user_id)
    )
  );

CREATE POLICY conference_permission_overrides_delete
  ON public.conference_permission_overrides
  FOR DELETE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_permissions'
    )
  );

CREATE POLICY conference_messages_select
  ON public.conference_messages
  FOR SELECT
  USING (
    public.bcc_072b_is_current_room_actor(room_id)
    AND message_scope = 'group'
    AND public.bcc_072b_current_has_permission(
      room_id, 'can_read_group_messages'
    )
  );

CREATE POLICY conference_messages_insert
  ON public.conference_messages
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_is_current_room_actor(room_id)
    AND (
      (
        sender_admission_id =
          public.bcc_072b_current_admission_id()
        AND sender_user_id IS NULL
      )
      OR
      (
        public.bcc_072b_current_admission_id() IS NULL
        AND sender_user_id = public.bcc_072b_current_user_id()
      )
    )
    AND message_scope = 'group'
    AND public.bcc_072b_current_has_permission(
      room_id, 'can_send_group_messages'
    )
  );

CREATE POLICY conference_call_sessions_select
  ON public.conference_call_sessions
  FOR SELECT
  USING (
    public.bcc_072b_is_current_room_actor(room_id)
    AND public.bcc_072b_current_has_permission(room_id, 'can_call')
    AND (
      caller_admission_id = public.bcc_072b_current_admission_id()
      OR caller_user_id = public.bcc_072b_current_user_id()
      OR callee_admission_id = public.bcc_072b_current_admission_id()
      OR callee_user_id = public.bcc_072b_current_user_id()
    )
  );

CREATE POLICY conference_call_sessions_insert
  ON public.conference_call_sessions
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_is_current_room_actor(room_id)
    AND public.bcc_072b_current_has_permission(room_id, 'can_call')
    AND (
      caller_admission_id = public.bcc_072b_current_admission_id()
      OR caller_user_id = public.bcc_072b_current_user_id()
    )
    AND (
      (
        callee_admission_id IS NOT NULL
        AND public.bcc_072b_has_permission(
          room_id, callee_admission_id, NULL, 'can_call'
        )
        AND (
          NOT public.bcc_072b_is_invisible_observer(
            room_id, callee_admission_id
          )
          OR public.bcc_072b_is_room_moderator(
            room_id, public.bcc_072b_current_user_id()
          )
        )
      )
      OR
      (
        callee_user_id IS NOT NULL
        AND public.bcc_072b_can_view_actor(
          room_id, NULL, callee_user_id
        )
        AND public.bcc_072b_has_permission(
          room_id, NULL, callee_user_id, 'can_call'
        )
      )
    )
  );

CREATE POLICY conference_call_sessions_update
  ON public.conference_call_sessions
  FOR UPDATE
  USING (
    public.bcc_072b_is_current_room_actor(room_id)
    AND public.bcc_072b_current_has_permission(room_id, 'can_call')
    AND (
      caller_admission_id = public.bcc_072b_current_admission_id()
      OR caller_user_id = public.bcc_072b_current_user_id()
      OR callee_admission_id = public.bcc_072b_current_admission_id()
      OR callee_user_id = public.bcc_072b_current_user_id()
    )
  )
  WITH CHECK (
    public.bcc_072b_is_current_room_actor(room_id)
    AND public.bcc_072b_current_has_permission(room_id, 'can_call')
    AND (
      caller_admission_id IS NULL
      OR public.bcc_072b_has_permission(
        room_id, caller_admission_id, NULL, 'can_call'
      )
    )
    AND (
      caller_user_id IS NULL
      OR public.bcc_072b_has_permission(
        room_id, NULL, caller_user_id, 'can_call'
      )
    )
    AND (
      callee_admission_id IS NULL
      OR public.bcc_072b_has_permission(
        room_id, callee_admission_id, NULL, 'can_call'
      )
    )
    AND (
      callee_user_id IS NULL
      OR public.bcc_072b_has_permission(
        room_id, NULL, callee_user_id, 'can_call'
      )
    )
    AND (
      callee_admission_id IS NULL
      OR NOT public.bcc_072b_is_invisible_observer(
        room_id, callee_admission_id
      )
      OR public.bcc_072b_is_room_moderator(
        room_id, public.bcc_072b_current_user_id()
      )
    )
    AND (
      caller_admission_id = public.bcc_072b_current_admission_id()
      OR caller_user_id = public.bcc_072b_current_user_id()
      OR callee_admission_id = public.bcc_072b_current_admission_id()
      OR callee_user_id = public.bcc_072b_current_user_id()
    )
  );

CREATE POLICY conference_interactions_select
  ON public.conference_interactions
  FOR SELECT
  USING (
    public.bcc_072b_can_view_interaction(
      id, room_id, interaction_kind
    )
  );

CREATE POLICY conference_interactions_insert
  ON public.conference_interactions
  FOR INSERT
  WITH CHECK (
    created_by_user_id = public.bcc_072b_current_user_id()
    AND public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
  );

CREATE POLICY conference_interactions_update
  ON public.conference_interactions
  FOR UPDATE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
  )
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
  );

CREATE POLICY conference_interaction_eligibility_select
  ON public.conference_interaction_eligibility
  FOR SELECT
  USING (
    (
      (
        admission_id = public.bcc_072b_current_admission_id()
        AND public.bcc_072b_is_admitted(room_id, admission_id)
        AND revoked_at IS NULL
      )
      OR
      (
        user_id = public.bcc_072b_current_user_id()
        AND public.bcc_072b_is_room_moderator(room_id, user_id)
        AND revoked_at IS NULL
      )
    )
    OR
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
  );

CREATE POLICY conference_interaction_eligibility_insert
  ON public.conference_interaction_eligibility
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND granted_by_user_id = public.bcc_072b_current_user_id()
    AND (
      user_id IS NULL
      OR public.bcc_072b_is_room_moderator(room_id, user_id)
    )
  );

CREATE POLICY conference_interaction_eligibility_update
  ON public.conference_interaction_eligibility
  FOR UPDATE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
  )
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND granted_by_user_id = public.bcc_072b_current_user_id()
    AND (
      user_id IS NULL
      OR public.bcc_072b_is_room_moderator(room_id, user_id)
    )
  );

CREATE POLICY conference_interaction_options_select
  ON public.conference_interaction_options
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_interaction_options.interaction_id
        AND i.room_id = public.conference_interaction_options.room_id
        AND public.bcc_072b_can_view_interaction(
          i.id, i.room_id, i.interaction_kind
        )
    )
  );

CREATE POLICY conference_interaction_options_insert
  ON public.conference_interaction_options
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_interaction_options.interaction_id
        AND i.room_id = public.conference_interaction_options.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_interaction_options_update
  ON public.conference_interaction_options
  FOR UPDATE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_interaction_options.interaction_id
        AND i.room_id = public.conference_interaction_options.room_id
        AND i.status = 'draft'
    )
  )
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_interaction_options.interaction_id
        AND i.room_id = public.conference_interaction_options.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_interaction_options_delete
  ON public.conference_interaction_options
  FOR DELETE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_interaction_options.interaction_id
        AND i.room_id = public.conference_interaction_options.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_judging_criteria_select
  ON public.conference_judging_criteria
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_judging_criteria.interaction_id
        AND i.room_id = public.conference_judging_criteria.room_id
        AND public.bcc_072b_can_view_interaction(
          i.id, i.room_id, i.interaction_kind
        )
    )
  );

CREATE POLICY conference_judging_criteria_insert
  ON public.conference_judging_criteria
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_judging_criteria.interaction_id
        AND i.room_id = public.conference_judging_criteria.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_judging_criteria_update
  ON public.conference_judging_criteria
  FOR UPDATE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_judging_criteria.interaction_id
        AND i.room_id = public.conference_judging_criteria.room_id
        AND i.status = 'draft'
    )
  )
  WITH CHECK (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_judging_criteria.interaction_id
        AND i.room_id = public.conference_judging_criteria.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_judging_criteria_delete
  ON public.conference_judging_criteria
  FOR DELETE
  USING (
    public.bcc_072b_current_has_permission(
      room_id, 'can_manage_interactions'
    )
    AND EXISTS (
      SELECT 1
      FROM public.conference_interactions AS i
      WHERE i.id = public.conference_judging_criteria.interaction_id
        AND i.room_id = public.conference_judging_criteria.room_id
        AND i.status = 'draft'
    )
  );

CREATE POLICY conference_interaction_responses_select
  ON public.conference_interaction_responses
  FOR SELECT
  USING (
    public.bcc_072b_can_access_response(id, room_id)
  );

CREATE POLICY conference_interaction_responses_insert
  ON public.conference_interaction_responses
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_is_current_room_actor(room_id)
    AND (
      (
        respondent_admission_id IS NOT NULL
        AND respondent_admission_id =
          public.bcc_072b_current_admission_id()
        AND public.bcc_072b_is_eligible(
          interaction_id,
          room_id,
          respondent_admission_id,
          NULL,
          true
        )
      )
      OR
      (
        respondent_user_id IS NOT NULL
        AND respondent_user_id = public.bcc_072b_current_user_id()
        AND public.bcc_072b_is_eligible(
          interaction_id,
          room_id,
          NULL,
          respondent_user_id,
          true
        )
      )
      OR
      (
        anonymous_receipt_hash IS NOT NULL
        AND current_setting(
          'bcc.validated_anonymous_interaction_id', true
        ) = interaction_id::text
        AND public.bcc_072b_is_eligible(
          interaction_id,
          room_id,
          public.bcc_072b_current_admission_id(),
          public.bcc_072b_current_user_id(),
          true
        )
      )
    )
  );

CREATE POLICY conference_interaction_selections_select
  ON public.conference_interaction_selections
  FOR SELECT
  USING (
    public.bcc_072b_can_access_response(response_id, room_id)
  );

CREATE POLICY conference_interaction_selections_insert
  ON public.conference_interaction_selections
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_can_access_response(response_id, room_id)
  );

CREATE POLICY conference_interaction_scores_select
  ON public.conference_interaction_scores
  FOR SELECT
  USING (
    public.bcc_072b_can_access_response(response_id, room_id)
  );

CREATE POLICY conference_interaction_scores_insert
  ON public.conference_interaction_scores
  FOR INSERT
  WITH CHECK (
    public.bcc_072b_can_access_response(response_id, room_id)
  );

CREATE VIEW public.conference_interaction_results
WITH (security_barrier = true)
AS
WITH visible_interactions AS (
  SELECT i.*
  FROM public.conference_interactions AS i
  WHERE public.bcc_072b_can_view_interaction(
          i.id, i.room_id, i.interaction_kind
        )
    AND (
      (
        i.status = 'closed'
        AND i.result_visibility = 'after_close'
      )
      OR
      (
        i.status = 'published'
        AND i.result_visibility IN ('after_close', 'after_publish', 'public')
      )
      OR
      (
        i.status = 'open'
        AND i.result_visibility = 'public'
      )
    )
),
judge_totals AS (
  SELECT
    r.id AS response_id,
    r.interaction_id,
    r.room_id,
    SUM(s.score * c.weight) AS weighted_total
  FROM public.conference_interaction_responses AS r
  JOIN public.conference_interaction_scores AS s
    ON s.response_id = r.id
   AND s.interaction_id = r.interaction_id
   AND s.room_id = r.room_id
  JOIN public.conference_judging_criteria AS c
    ON c.id = s.criterion_id
   AND c.interaction_id = s.interaction_id
   AND c.room_id = s.room_id
  GROUP BY r.id, r.interaction_id, r.room_id
)
SELECT
  i.id AS interaction_id,
  i.room_id,
  i.interaction_kind,
  'option_vote_count'::text AS metric,
  o.id AS metric_id,
  o.label AS metric_label,
  count(DISTINCT r.id)::bigint AS response_count,
  count(DISTINCT r.id)::numeric AS aggregate_value
FROM visible_interactions AS i
JOIN public.conference_interaction_options AS o
  ON o.interaction_id = i.id
 AND o.room_id = i.room_id
LEFT JOIN public.conference_interaction_selections AS s
  ON s.option_id = o.id
 AND s.interaction_id = o.interaction_id
 AND s.room_id = o.room_id
LEFT JOIN public.conference_interaction_responses AS r
  ON r.id = s.response_id
 AND r.interaction_id = s.interaction_id
 AND r.room_id = s.room_id
WHERE i.interaction_kind = 'vote'
GROUP BY i.id, i.room_id, i.interaction_kind, o.id, o.label
UNION ALL
SELECT
  i.id,
  i.room_id,
  i.interaction_kind,
  'criterion_weighted_average'::text,
  c.id,
  c.label,
  count(DISTINCT r.id)::bigint,
  avg(s.score * c.weight)::numeric
FROM visible_interactions AS i
JOIN public.conference_judging_criteria AS c
  ON c.interaction_id = i.id
 AND c.room_id = i.room_id
LEFT JOIN public.conference_interaction_scores AS s
  ON s.criterion_id = c.id
 AND s.interaction_id = c.interaction_id
 AND s.room_id = c.room_id
LEFT JOIN public.conference_interaction_responses AS r
  ON r.id = s.response_id
 AND r.interaction_id = s.interaction_id
 AND r.room_id = s.room_id
WHERE i.interaction_kind = 'judging'
GROUP BY i.id, i.room_id, i.interaction_kind, c.id, c.label
UNION ALL
SELECT
  i.id,
  i.room_id,
  i.interaction_kind,
  'weighted_judging_total'::text,
  NULL::uuid,
  'Weighted total'::text,
  count(jt.response_id)::bigint,
  avg(jt.weighted_total)::numeric
FROM visible_interactions AS i
LEFT JOIN judge_totals AS jt
  ON jt.interaction_id = i.id
 AND jt.room_id = i.room_id
WHERE i.interaction_kind = 'judging'
GROUP BY i.id, i.room_id, i.interaction_kind;

COMMENT ON TABLE public.conference_permission_overrides IS
  'Nullable fields deny by default. Rows target an admission or an authenticated room moderator user. Only a moderator authorized for this programme may grant or revoke overrides. Never trust a client-supplied role or permission.';

COMMENT ON TABLE public.conference_interaction_eligibility IS
  'Explicit per-admission or moderator-user eligibility. Named submissions consume an eligible row atomically; anonymous receipt validation and eligibility consumption are completed by the backend in the same transaction.';

COMMENT ON COLUMN public.conference_interaction_responses.anonymous_receipt_hash IS
  'SHA-256 digest of a random one-time anonymous receipt; never store the raw receipt or respondent identity in anonymous mode. This alone does not provide cryptographic anonymity against privileged operators or timing correlation.';

COMMENT ON TABLE public.conference_messages IS
  'Messages use admission identity for participants and authenticated user identity for the authorized room moderator. Private messages authorize both endpoints; invisible observers are excluded from ordinary recipient discovery.';

COMMENT ON TABLE public.conference_call_sessions IS
  'Participants use admission identity; the authorized programme moderator may use authenticated user identity. Signaling packets and recipient IDs are not authorization. Revalidate permissions on accept, reconnect, and termination. Delete expired history only under the approved retention policy.';

COMMENT ON TABLE public.conference_interactions IS
  'Only authorized room moderators manage exercises. Results remain hidden until the configured publication policy permits visibility.';

REVOKE ALL ON
  public.conference_permission_overrides,
  public.conference_messages,
  public.conference_call_sessions,
  public.conference_interactions,
  public.conference_interaction_eligibility,
  public.conference_interaction_options,
  public.conference_judging_criteria,
  public.conference_interaction_responses,
  public.conference_interaction_selections,
  public.conference_interaction_scores
FROM PUBLIC, bridecity_connect_app;

GRANT USAGE ON SCHEMA public TO bridecity_connect_app;

GRANT SELECT, INSERT, UPDATE
  ON public.conference_permission_overrides
  TO bridecity_connect_app;
GRANT SELECT, INSERT, UPDATE
  ON public.conference_messages
  TO bridecity_connect_app;
GRANT SELECT, INSERT, UPDATE
  ON public.conference_call_sessions,
     public.conference_interactions,
     public.conference_interaction_eligibility
  TO bridecity_connect_app;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.conference_interaction_options,
     public.conference_judging_criteria
  TO bridecity_connect_app;
GRANT SELECT, INSERT
  ON public.conference_interaction_responses,
     public.conference_interaction_selections,
     public.conference_interaction_scores
  TO bridecity_connect_app;

REVOKE ALL ON public.conference_interaction_results FROM PUBLIC;
GRANT SELECT ON public.conference_interaction_results
  TO bridecity_connect_app;

REVOKE ALL ON FUNCTION public.bcc_072b_current_admission_id()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_current_user_id()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_is_admitted(uuid, uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_is_room_moderator(uuid, uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_has_permission(uuid, uuid, uuid, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_current_has_permission(uuid, text)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_is_current_room_actor(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_is_eligible(
  uuid, uuid, uuid, uuid, boolean
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_can_view_interaction(
  uuid, uuid, text
) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_is_invisible_observer(uuid, uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_can_view_actor(uuid, uuid, uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_can_access_response(uuid, uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_interaction_transition()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_response_submission()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_response_contents()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_judging_score()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_call_transition()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_prevent_busy_calls()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_validate_message_read_receipt()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_seed_moderator_permissions(uuid)
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_seed_permissions_for_new_room()
  FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_072b_sync_moderator_permissions_for_programme()
  FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.bcc_072b_current_admission_id()
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_current_user_id()
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_is_admitted(uuid, uuid)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_is_room_moderator(uuid, uuid)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_has_permission(uuid, uuid, uuid, text)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_current_has_permission(uuid, text)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_is_current_room_actor(uuid)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_is_eligible(
  uuid, uuid, uuid, uuid, boolean
) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_can_view_interaction(
  uuid, uuid, text
) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_is_invisible_observer(uuid, uuid)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_can_view_actor(uuid, uuid, uuid)
  TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_072b_can_access_response(uuid, uuid)
  TO bridecity_connect_app;

-- Existing application tables remain owned by postgres. The application
-- role owns none of these tables; RLS and the scoped grants above apply to it.

COMMIT;

-- Rollback proposal (run separately, only if approved and only after checking
-- that no dependent application release or retained records remain):
--
-- BEGIN;
-- DROP TABLE public.conference_interaction_scores;
-- DROP TABLE public.conference_interaction_selections;
-- DROP TABLE public.conference_interaction_responses;
-- DROP TABLE public.conference_judging_criteria;
-- DROP TABLE public.conference_interaction_options;
-- DROP TABLE public.conference_interaction_eligibility;
-- DROP TABLE public.conference_interactions;
-- DROP TABLE public.conference_call_sessions;
-- DROP TABLE public.conference_messages;
-- DROP TABLE public.conference_permission_overrides;
-- DROP INDEX public.conference_admissions_id_room_072b_uq;
-- COMMIT;
