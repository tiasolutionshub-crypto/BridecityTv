BEGIN;

DO $bcc$
DECLARE
  app_role record;
  playout_role record;
  retention_role record;
BEGIN
  SELECT r.rolsuper, r.rolbypassrls, r.rolcreatedb, r.rolcreaterole
  INTO app_role
  FROM pg_catalog.pg_roles AS r
  WHERE r.rolname = 'bridecity_connect_app';
  IF NOT FOUND
     OR app_role.rolsuper
     OR app_role.rolbypassrls
     OR app_role.rolcreatedb
     OR app_role.rolcreaterole THEN
    RAISE EXCEPTION 'bridecity_connect_app must exist without elevated role attributes';
  END IF;

  SELECT r.rolcanlogin, r.rolsuper, r.rolbypassrls,
         r.rolcreatedb, r.rolcreaterole, r.rolinherit
  INTO playout_role
  FROM pg_catalog.pg_roles AS r
  WHERE r.rolname = 'bcc_playout_worker';
  IF NOT FOUND
     OR NOT playout_role.rolcanlogin
     OR playout_role.rolsuper
     OR playout_role.rolbypassrls
     OR playout_role.rolcreatedb
     OR playout_role.rolcreaterole
     OR playout_role.rolinherit THEN
    RAISE EXCEPTION 'Pre-provision bcc_playout_worker as a restricted NOINHERIT login role';
  END IF;

  SELECT r.rolcanlogin, r.rolsuper, r.rolbypassrls,
         r.rolcreatedb, r.rolcreaterole, r.rolinherit
  INTO retention_role
  FROM pg_catalog.pg_roles AS r
  WHERE r.rolname = 'bcc_retention_worker';
  IF NOT FOUND
     OR NOT retention_role.rolcanlogin
     OR retention_role.rolsuper
     OR retention_role.rolbypassrls
     OR retention_role.rolcreatedb
     OR retention_role.rolcreaterole
     OR retention_role.rolinherit THEN
    RAISE EXCEPTION 'Pre-provision bcc_retention_worker as a restricted NOINHERIT login role';
  END IF;

  IF pg_catalog.pg_has_role(
       'bridecity_connect_app',
       'bcc_playout_worker',
       'MEMBER'
     )
     OR pg_catalog.pg_has_role(
       'bridecity_connect_app',
       'bcc_retention_worker',
       'MEMBER'
     ) THEN
    RAISE EXCEPTION 'Application role must not inherit worker identities';
  END IF;

  IF EXISTS(
    SELECT 1
    FROM pg_catalog.pg_auth_members AS membership
    JOIN pg_catalog.pg_roles AS worker_role
      ON membership.roleid=worker_role.oid
      OR membership.member=worker_role.oid
    WHERE worker_role.rolname IN ('bcc_playout_worker','bcc_retention_worker')
  ) THEN
    RAISE EXCEPTION 'Worker roles must not inherit memberships or be assumable by other roles';
  END IF;
END
$bcc$;

CREATE TABLE IF NOT EXISTS public.bcc_schema_migrations (
  name text PRIMARY KEY,
  checksum text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

DO $bcc$
DECLARE
  prior_checksum text;
BEGIN
  SELECT m.checksum INTO prior_checksum
  FROM public.bcc_schema_migrations AS m
  WHERE m.name = '20261126_073e3_conference_communication_corrected';
  IF prior_checksum IS NOT NULL THEN
    RAISE EXCEPTION 'Migration 20261126_073e3_conference_communication_corrected is already applied';
  END IF;
END
$bcc$;

CREATE UNIQUE INDEX IF NOT EXISTS conference_admissions_id_room_uq
  ON public.conference_admissions(id, room_id);

CREATE TABLE IF NOT EXISTS public.conference_permission_overrides (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  admission_id uuid,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  granted_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  visibility text CHECK(visibility IS NULL OR visibility IN ('visible','invisible')),
  can_view_presence boolean NOT NULL DEFAULT false,
  can_publish_audio boolean NOT NULL DEFAULT false,
  can_publish_video boolean NOT NULL DEFAULT false,
  can_share_screen boolean NOT NULL DEFAULT false,
  can_subscribe_media boolean NOT NULL DEFAULT false,
  can_read_group_messages boolean NOT NULL DEFAULT false,
  can_send_group_messages boolean NOT NULL DEFAULT false,
  can_call boolean NOT NULL DEFAULT false,
  can_vote boolean NOT NULL DEFAULT false,
  can_judge boolean NOT NULL DEFAULT false,
  can_manage_interactions boolean NOT NULL DEFAULT false,
  can_manage_permissions boolean NOT NULL DEFAULT false,
  can_remove_participants boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT conference_permission_overrides_principal_ck CHECK(
    (admission_id IS NOT NULL AND user_id IS NULL)
    OR (admission_id IS NULL AND user_id IS NOT NULL)
  ),
  CONSTRAINT conference_permission_overrides_admission_room_fk
    FOREIGN KEY(admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS conference_permission_overrides_admission_uq
  ON public.conference_permission_overrides(room_id,admission_id)
  WHERE revoked_at IS NULL AND admission_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS conference_permission_overrides_user_uq
  ON public.conference_permission_overrides(room_id,user_id)
  WHERE revoked_at IS NULL AND user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.conference_group_messages (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  sender_admission_id uuid,
  sender_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  body text NOT NULL CHECK(char_length(btrim(body)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '30 days'),
  deleted_at timestamptz,
  CONSTRAINT conference_group_messages_sender_ck CHECK(
    (sender_admission_id IS NOT NULL AND sender_user_id IS NULL)
    OR (sender_admission_id IS NULL AND sender_user_id IS NOT NULL)
  ),
  CONSTRAINT conference_group_messages_sender_room_fk
    FOREIGN KEY(sender_admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS conference_group_messages_history_idx
  ON public.conference_group_messages(room_id,created_at DESC,id DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS conference_group_messages_expiry_idx
  ON public.conference_group_messages(expires_at)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.conference_private_rooms (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  protocol text NOT NULL CHECK(protocol IN ('signal-protocol-compatible','mls-compatible')),
  protocol_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS conference_private_rooms_id_room_uq
  ON public.conference_private_rooms(id,room_id);

CREATE TABLE IF NOT EXISTS public.conference_private_room_invitations (
  id uuid PRIMARY KEY,
  private_room_id uuid NOT NULL,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  invited_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  invited_admission_id uuid,
  invited_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','accepted','revoked','declined','expired')),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT private_invitation_room_fk
    FOREIGN KEY(private_room_id,room_id)
    REFERENCES public.conference_private_rooms(id,room_id) ON DELETE CASCADE,
  CONSTRAINT private_invitation_admission_room_fk
    FOREIGN KEY(invited_admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS conference_private_pending_invitation_uq
  ON public.conference_private_room_invitations(private_room_id,invited_user_id)
  WHERE status='pending';

CREATE UNIQUE INDEX IF NOT EXISTS conference_private_invitation_id_room_uq
  ON public.conference_private_room_invitations(id,private_room_id,room_id);

CREATE TABLE IF NOT EXISTS public.conference_private_room_members (
  private_room_id uuid NOT NULL,
  room_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  admission_id uuid,
  device_id uuid NOT NULL,
  invitation_id uuid NOT NULL,
  public_identity_key bytea NOT NULL,
  public_prekey bytea,
  key_fingerprint text NOT NULL,
  key_updated_at timestamptz NOT NULL DEFAULT now(),
  joined_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY(private_room_id,user_id,device_id),
  CONSTRAINT private_member_room_fk
    FOREIGN KEY(private_room_id,room_id)
    REFERENCES public.conference_private_rooms(id,room_id) ON DELETE CASCADE,
  CONSTRAINT private_member_invitation_fk
    FOREIGN KEY(invitation_id,private_room_id,room_id)
    REFERENCES public.conference_private_room_invitations(id,private_room_id,room_id)
    ON DELETE RESTRICT,
  CONSTRAINT private_member_admission_room_fk
    FOREIGN KEY(admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE,
  CONSTRAINT private_member_key_ck CHECK(
    octet_length(public_identity_key) BETWEEN 32 AND 1024
    AND char_length(key_fingerprint) BETWEEN 16 AND 128
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS conference_private_member_invitation_uq
  ON public.conference_private_room_members(invitation_id,device_id);

CREATE TABLE IF NOT EXISTS public.conference_call_sessions (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  caller_admission_id uuid NOT NULL,
  callee_admission_id uuid NOT NULL,
  caller_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  callee_user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  media_mode text NOT NULL CHECK(media_mode IN ('audio','video')),
  status text NOT NULL DEFAULT 'ringing'
    CHECK(status IN ('ringing','accepted','rejected','ended','expired','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  answered_at timestamptz,
  ended_at timestamptz,
  expires_at timestamptz NOT NULL,
  expires_at_history timestamptz,
  CONSTRAINT conference_call_sessions_distinct_ck CHECK(caller_admission_id <> callee_admission_id),
  CONSTRAINT conference_call_sessions_caller_room_fk
    FOREIGN KEY(caller_admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE,
  CONSTRAINT conference_call_sessions_callee_room_fk
    FOREIGN KEY(callee_admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE,
  CONSTRAINT conference_call_sessions_terminal_ck CHECK(
    (status='ringing' AND answered_at IS NULL AND ended_at IS NULL)
    OR (status='accepted' AND answered_at IS NOT NULL AND ended_at IS NULL)
    OR (status IN ('rejected','ended','expired','cancelled') AND ended_at IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS conference_call_sessions_active_idx
  ON public.conference_call_sessions(room_id,status,expires_at)
  WHERE status IN ('ringing','accepted');
CREATE INDEX IF NOT EXISTS conference_call_sessions_active_caller_user_idx
  ON public.conference_call_sessions(caller_user_id)
  WHERE status IN ('ringing','accepted');
CREATE INDEX IF NOT EXISTS conference_call_sessions_active_callee_user_idx
  ON public.conference_call_sessions(callee_user_id)
  WHERE status IN ('ringing','accepted');
CREATE INDEX IF NOT EXISTS conference_call_sessions_history_expiry_idx
  ON public.conference_call_sessions(expires_at_history)
  WHERE expires_at_history IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS conference_call_sessions_active_pair_uq
  ON public.conference_call_sessions(
    room_id,
    LEAST(caller_admission_id::text,callee_admission_id::text),
    GREATEST(caller_admission_id::text,callee_admission_id::text)
  )
  WHERE status IN ('ringing','accepted');
CREATE UNIQUE INDEX IF NOT EXISTS conference_call_sessions_active_user_pair_uq
  ON public.conference_call_sessions(
    room_id,
    LEAST(caller_user_id,callee_user_id),
    GREATEST(caller_user_id,callee_user_id)
  )
  WHERE status IN ('ringing','accepted')
    AND caller_user_id IS NOT NULL
    AND callee_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.conference_interactions (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  created_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  interaction_kind text NOT NULL CHECK(interaction_kind IN ('vote','judging')),
  response_mode text NOT NULL CHECK(response_mode IN ('single_choice','multiple_choice','score')),
  anonymity_mode text NOT NULL DEFAULT 'named' CHECK(anonymity_mode IN ('named','anonymous')),
  result_visibility text NOT NULL DEFAULT 'hidden'
    CHECK(result_visibility IN ('hidden','after_close','after_publish','public')),
  status text NOT NULL DEFAULT 'draft'
    CHECK(status IN ('draft','open','closed','published','cancelled')),
  title text NOT NULL CHECK(char_length(btrim(title)) BETWEEN 1 AND 200),
  instructions text,
  choices jsonb,
  criteria jsonb,
  opens_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  CONSTRAINT conference_interactions_lifecycle_ck CHECK(
    opens_at IS NULL OR closes_at IS NULL OR closes_at>opens_at
  ),
  CONSTRAINT conference_interactions_kind_response_ck CHECK(
    (interaction_kind='vote' AND response_mode IN ('single_choice','multiple_choice'))
    OR (interaction_kind='judging' AND response_mode='score')
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS conference_interactions_id_room_uq
  ON public.conference_interactions(id,room_id);

CREATE TABLE IF NOT EXISTS public.conference_interaction_eligibility (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  interaction_id uuid NOT NULL,
  admission_id uuid,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  granted_by_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  consumed_at timestamptz,
  consumed_response_id uuid,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conference_interaction_eligibility_principal_ck CHECK(
    (admission_id IS NOT NULL AND user_id IS NULL)
    OR (admission_id IS NULL AND user_id IS NOT NULL)
  ),
  CONSTRAINT conference_interaction_eligibility_interaction_room_fk
    FOREIGN KEY(interaction_id,room_id)
    REFERENCES public.conference_interactions(id,room_id) ON DELETE CASCADE,
  CONSTRAINT conference_interaction_eligibility_admission_room_fk
    FOREIGN KEY(admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS conference_interaction_eligibility_id_room_uq
  ON public.conference_interaction_eligibility(id,room_id);
CREATE UNIQUE INDEX IF NOT EXISTS conference_interaction_eligibility_admission_uq
  ON public.conference_interaction_eligibility(interaction_id,admission_id)
  WHERE revoked_at IS NULL AND admission_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.conference_interaction_responses (
  id uuid PRIMARY KEY,
  room_id uuid NOT NULL REFERENCES public.conference_rooms(id) ON DELETE CASCADE,
  interaction_id uuid NOT NULL,
  eligibility_id uuid NOT NULL,
  admission_id uuid,
  user_id uuid REFERENCES public.users(id) ON DELETE CASCADE,
  choice_ids jsonb,
  scores jsonb,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT conference_interaction_response_principal_ck CHECK(
    (admission_id IS NOT NULL AND user_id IS NULL)
    OR (admission_id IS NULL AND user_id IS NOT NULL)
  ),
  CONSTRAINT conference_interaction_response_payload_ck CHECK(
    (choice_ids IS NOT NULL AND scores IS NULL)
    OR (choice_ids IS NULL AND scores IS NOT NULL)
  ),
  CONSTRAINT conference_interaction_response_interaction_room_fk
    FOREIGN KEY(interaction_id,room_id)
    REFERENCES public.conference_interactions(id,room_id) ON DELETE CASCADE,
  CONSTRAINT conference_interaction_response_eligibility_fk
    FOREIGN KEY(eligibility_id,room_id)
    REFERENCES public.conference_interaction_eligibility(id,room_id) ON DELETE RESTRICT,
  CONSTRAINT conference_interaction_response_admission_room_fk
    FOREIGN KEY(admission_id,room_id)
    REFERENCES public.conference_admissions(id,room_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS conference_interaction_responses_eligibility_uq
  ON public.conference_interaction_responses(eligibility_id);

CREATE TABLE IF NOT EXISTS public.media_assets (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  approved_by_user_id uuid REFERENCES public.users(id) ON DELETE RESTRICT,
  media_kind text NOT NULL CHECK(media_kind IN ('audio','video')),
  original_name text NOT NULL,
  protected_path text NOT NULL,
  content_type text NOT NULL,
  byte_size bigint NOT NULL CHECK(byte_size>0),
  duration_seconds numeric(12,3),
  thumbnail_path text,
  category text,
  title text NOT NULL,
  approval_status text NOT NULL DEFAULT 'draft'
    CHECK(approval_status IN ('draft','pending','approved','rejected','archived')),
  upload_status text NOT NULL DEFAULT 'uploading'
    CHECK(upload_status IN ('uploading','validating','ready','failed','deleted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  CONSTRAINT media_assets_approval_ck CHECK(
    (approval_status='approved' AND approved_by_user_id IS NOT NULL
      AND upload_status='ready')
    OR (approval_status<>'approved')
  )
);
CREATE INDEX IF NOT EXISTS media_assets_owner_status_idx
  ON public.media_assets(owner_user_id,approval_status,upload_status);

CREATE TABLE IF NOT EXISTS public.media_playlists (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK(status IN ('draft','approved','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.media_playlist_items (
  playlist_id uuid NOT NULL REFERENCES public.media_playlists(id) ON DELETE CASCADE,
  media_asset_id uuid NOT NULL REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  position integer NOT NULL CHECK(position>0),
  PRIMARY KEY(playlist_id,position),
  UNIQUE(playlist_id,media_asset_id)
);

CREATE TABLE IF NOT EXISTS public.television_schedules (
  id uuid PRIMARY KEY,
  owner_user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  media_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  playlist_id uuid REFERENCES public.media_playlists(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  timezone text NOT NULL DEFAULT 'Africa/Lagos',
  recurrence_rule text,
  priority integer NOT NULL CHECK(priority BETWEEN 1 AND 6),
  status text NOT NULL DEFAULT 'draft'
    CHECK(status IN ('draft','approved','cancelled','completed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT television_schedules_source_ck CHECK(
    (media_asset_id IS NOT NULL AND playlist_id IS NULL)
    OR (media_asset_id IS NULL AND playlist_id IS NOT NULL)
  ),
  CONSTRAINT television_schedules_time_ck CHECK(ends_at IS NULL OR ends_at>starts_at)
);

CREATE TABLE IF NOT EXISTS public.television_playout_runs (
  id uuid PRIMARY KEY,
  schedule_id uuid NOT NULL REFERENCES public.television_schedules(id) ON DELETE RESTRICT,
  media_asset_id uuid REFERENCES public.media_assets(id) ON DELETE RESTRICT,
  playlist_id uuid REFERENCES public.media_playlists(id) ON DELETE RESTRICT,
  output_owner text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','preloading','on_air','completed','failed','cancelled')),
  started_at timestamptz,
  completed_at timestamptz,
  progress_seconds numeric(12,3) NOT NULL DEFAULT 0,
  error_code text,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(schedule_id,idempotency_key)
);

CREATE UNIQUE INDEX IF NOT EXISTS television_playout_one_active_owner_uq
  ON public.television_playout_runs(output_owner)
  WHERE status IN ('pending','preloading','on_air');

CREATE OR REPLACE FUNCTION public.bcc_current_admission_id()
RETURNS uuid LANGUAGE sql STABLE
SET search_path=pg_catalog,public
AS $$ SELECT NULLIF(current_setting('bcc.conference_admission_id',true),'')::uuid $$;

CREATE OR REPLACE FUNCTION public.bcc_current_user_id()
RETURNS uuid LANGUAGE sql STABLE
SET search_path=pg_catalog,public
AS $$ SELECT NULLIF(current_setting('bcc.conference_user_id',true),'')::uuid $$;

CREATE OR REPLACE FUNCTION public.bcc_is_admitted(target_room_id uuid,target_admission_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT EXISTS (
  SELECT ca.id
  FROM public.conference_admissions AS ca
  WHERE ca.id=target_admission_id
    AND ca.room_id=target_room_id
    AND ca.status='admitted'
) $$;

CREATE OR REPLACE FUNCTION public.bcc_is_room_moderator(target_room_id uuid,target_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT EXISTS (
  SELECT 1
  FROM public.conference_rooms AS cr
  JOIN public.programmes AS p ON p.id=cr.programme_id
  JOIN public.users AS u ON u.id=p.moderator_id
  JOIN public.platform_roles AS pr ON pr.user_id=u.id
  WHERE cr.id=target_room_id
    AND p.status='published'
    AND p.moderator_id=target_user_id
    AND u.status='active'
    AND u.email_verified_at IS NOT NULL
    AND pr.role='approved_moderator'
    AND pr.revoked_at IS NULL
) $$;

CREATE OR REPLACE FUNCTION public.bcc_conference_admission_role_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF NEW.role='moderator'
     AND (
       NEW.user_id IS NULL
       OR NEW.status<>'admitted'
       OR NOT public.bcc_is_room_moderator(NEW.room_id,NEW.user_id)
     ) THEN
    RAISE EXCEPTION 'Moderator admission requires the active approved programme moderator';
  END IF;
  RETURN NEW;
END
$$;
DROP TRIGGER IF EXISTS conference_admission_role_guard_trg
  ON public.conference_admissions;
CREATE TRIGGER conference_admission_role_guard_trg
BEFORE INSERT OR UPDATE OF role,user_id,room_id,status
ON public.conference_admissions
FOR EACH ROW EXECUTE FUNCTION public.bcc_conference_admission_role_guard();

CREATE OR REPLACE FUNCTION public.bcc_group_permission(
  target_room_id uuid,
  permission_name text
)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  actor_admission_id uuid:=public.bcc_current_admission_id();
  actor_user_id uuid:=public.bcc_current_user_id();
  role text;
  visibility text;
  override_record record;
  override_granted boolean;
  moderator_authorized boolean:=false;
BEGIN
  IF permission_name NOT IN (
    'can_view_presence','can_publish_audio','can_publish_video','can_share_screen',
    'can_subscribe_media','can_read_group_messages','can_send_group_messages',
    'can_call','can_vote','can_judge','can_manage_interactions',
    'can_manage_permissions','can_remove_participants'
  ) THEN
    RETURN false;
  END IF;

  IF actor_admission_id IS NOT NULL THEN
    IF NOT public.bcc_is_admitted(target_room_id,actor_admission_id) THEN
      RETURN false;
    END IF;
    SELECT ca.role, po.visibility
      INTO role, visibility
    FROM public.conference_admissions AS ca
    LEFT JOIN public.conference_permission_overrides AS po
      ON po.room_id=ca.room_id
     AND po.admission_id=ca.id
     AND po.revoked_at IS NULL
    WHERE ca.id=actor_admission_id AND ca.room_id=target_room_id;
    IF role IS NULL THEN RETURN false; END IF;
    IF actor_user_id IS NOT NULL AND NOT EXISTS(
      SELECT 1
      FROM public.conference_admissions AS ca
      WHERE ca.id=actor_admission_id
        AND ca.room_id=target_room_id
        AND ca.user_id=actor_user_id
        AND ca.status='admitted'
    ) THEN
      RETURN false;
    END IF;
    IF role='moderator' AND (
      actor_user_id IS NULL
      OR NOT public.bcc_is_room_moderator(target_room_id,actor_user_id)
    ) THEN
      RETURN false;
    END IF;
    IF role='observer' AND permission_name IN ('can_publish_audio','can_publish_video','can_share_screen') THEN
      RETURN false;
    END IF;
    IF role='observer' AND visibility='invisible'
       AND permission_name='can_view_presence' THEN
      moderator_authorized:=public.bcc_is_room_moderator(
        target_room_id,public.bcc_current_user_id()
      );
      IF NOT moderator_authorized THEN RETURN false; END IF;
    END IF;

    SELECT po.* INTO override_record
    FROM public.conference_permission_overrides AS po
    WHERE po.room_id=target_room_id
      AND po.admission_id=actor_admission_id
      AND po.revoked_at IS NULL
    LIMIT 1;
    IF override_record IS NOT NULL THEN
      override_granted:=CASE permission_name
        WHEN 'can_view_presence' THEN override_record.can_view_presence
        WHEN 'can_publish_audio' THEN override_record.can_publish_audio
        WHEN 'can_publish_video' THEN override_record.can_publish_video
        WHEN 'can_share_screen' THEN override_record.can_share_screen
        WHEN 'can_subscribe_media' THEN override_record.can_subscribe_media
        WHEN 'can_read_group_messages' THEN override_record.can_read_group_messages
        WHEN 'can_send_group_messages' THEN override_record.can_send_group_messages
        WHEN 'can_call' THEN override_record.can_call
        WHEN 'can_vote' THEN override_record.can_vote
        WHEN 'can_judge' THEN override_record.can_judge
        WHEN 'can_manage_interactions' THEN override_record.can_manage_interactions
        WHEN 'can_manage_permissions' THEN override_record.can_manage_permissions
        WHEN 'can_remove_participants' THEN override_record.can_remove_participants
        ELSE false
      END;
      IF override_granted IS TRUE THEN RETURN true; END IF;
      RETURN false;
    END IF;

    RETURN CASE
      WHEN role='moderator' THEN permission_name IN (
        'can_view_presence','can_subscribe_media','can_read_group_messages',
        'can_send_group_messages','can_call','can_manage_interactions',
        'can_manage_permissions','can_remove_participants'
      )
      WHEN role='speaker' THEN permission_name IN (
        'can_view_presence','can_publish_audio','can_publish_video',
        'can_share_screen','can_subscribe_media','can_read_group_messages',
        'can_send_group_messages','can_call'
      )
      WHEN role='participant' THEN permission_name IN (
        'can_view_presence','can_publish_audio','can_publish_video',
        'can_subscribe_media','can_read_group_messages',
        'can_send_group_messages','can_call'
      )
      WHEN role='observer' THEN permission_name IN (
        'can_view_presence','can_subscribe_media','can_read_group_messages'
      )
      ELSE false
    END;
  END IF;

  IF actor_user_id IS NOT NULL
     AND public.bcc_is_room_moderator(target_room_id,actor_user_id) THEN
    SELECT po.* INTO override_record
    FROM public.conference_permission_overrides AS po
    WHERE po.room_id=target_room_id
      AND po.user_id=actor_user_id
      AND po.revoked_at IS NULL
    LIMIT 1;
    IF override_record IS NOT NULL THEN
      override_granted:=CASE permission_name
        WHEN 'can_view_presence' THEN override_record.can_view_presence
        WHEN 'can_publish_audio' THEN override_record.can_publish_audio
        WHEN 'can_publish_video' THEN override_record.can_publish_video
        WHEN 'can_share_screen' THEN override_record.can_share_screen
        WHEN 'can_subscribe_media' THEN override_record.can_subscribe_media
        WHEN 'can_read_group_messages' THEN override_record.can_read_group_messages
        WHEN 'can_send_group_messages' THEN override_record.can_send_group_messages
        WHEN 'can_call' THEN override_record.can_call
        WHEN 'can_vote' THEN override_record.can_vote
        WHEN 'can_judge' THEN override_record.can_judge
        WHEN 'can_manage_interactions' THEN override_record.can_manage_interactions
        WHEN 'can_manage_permissions' THEN override_record.can_manage_permissions
        WHEN 'can_remove_participants' THEN override_record.can_remove_participants
        ELSE false
      END;
      IF override_granted IS TRUE THEN RETURN true; END IF;
    END IF;
    RETURN permission_name IN (
      'can_view_presence','can_publish_audio','can_publish_video','can_share_screen',
      'can_subscribe_media','can_read_group_messages','can_send_group_messages',
      'can_call','can_manage_interactions','can_manage_permissions','can_remove_participants'
    );
  END IF;

  RETURN false;
END
$$;

REVOKE ALL ON FUNCTION public.bcc_current_admission_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_current_user_id() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_is_admitted(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_is_room_moderator(uuid,uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bcc_group_permission(uuid,text) FROM PUBLIC;

ALTER TABLE public.conference_permission_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_permission_overrides FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_group_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_group_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_rooms FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_room_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_room_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_room_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_private_room_members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_call_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_call_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_eligibility ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_eligibility FORCE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conference_interaction_responses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_assets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.media_playlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_playlists FORCE ROW LEVEL SECURITY;
ALTER TABLE public.media_playlist_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_playlist_items FORCE ROW LEVEL SECURITY;
ALTER TABLE public.television_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.television_schedules FORCE ROW LEVEL SECURITY;
ALTER TABLE public.television_playout_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.television_playout_runs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conference_permission_overrides_read ON public.conference_permission_overrides;
CREATE POLICY conference_permission_overrides_read
ON public.conference_permission_overrides FOR SELECT USING(
  public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
  OR (admission_id IS NOT NULL
      AND public.bcc_is_admitted(room_id,admission_id)
      AND admission_id=public.bcc_current_admission_id())
  OR (user_id IS NOT NULL AND user_id=public.bcc_current_user_id())
);

DROP POLICY IF EXISTS conference_permission_overrides_write ON public.conference_permission_overrides;
CREATE POLICY conference_permission_overrides_write
ON public.conference_permission_overrides FOR ALL
USING(public.bcc_is_room_moderator(room_id,public.bcc_current_user_id()))
WITH CHECK(public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
  AND granted_by_user_id=public.bcc_current_user_id());

DROP POLICY IF EXISTS conference_group_messages_select ON public.conference_group_messages;
CREATE POLICY conference_group_messages_select
ON public.conference_group_messages FOR SELECT USING(
  deleted_at IS NULL
  AND expires_at>now()
  AND public.bcc_group_permission(room_id,'can_read_group_messages')
);
DROP POLICY IF EXISTS conference_group_messages_insert ON public.conference_group_messages;
CREATE POLICY conference_group_messages_insert
ON public.conference_group_messages FOR INSERT WITH CHECK(
  deleted_at IS NULL
  AND (
    sender_admission_id=public.bcc_current_admission_id()
    OR sender_user_id=public.bcc_current_user_id()
  )
  AND public.bcc_group_permission(room_id,'can_send_group_messages')
);
DROP POLICY IF EXISTS conference_group_messages_moderator_delete ON public.conference_group_messages;
CREATE POLICY conference_group_messages_moderator_delete
ON public.conference_group_messages FOR DELETE USING(
  public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
);

CREATE OR REPLACE FUNCTION public.bcc_group_message_retention_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF NEW.created_at>now()
     OR NEW.expires_at<NEW.created_at
     OR NEW.expires_at>NEW.created_at+interval '30 days' THEN
    RAISE EXCEPTION 'Public group message retention cannot exceed 30 days';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conference_group_message_retention_guard_trg
  ON public.conference_group_messages;
CREATE TRIGGER conference_group_message_retention_guard_trg
BEFORE INSERT ON public.conference_group_messages
FOR EACH ROW EXECUTE FUNCTION public.bcc_group_message_retention_guard();

DROP POLICY IF EXISTS conference_private_room_owner ON public.conference_private_rooms;
CREATE POLICY conference_private_room_owner
ON public.conference_private_rooms FOR ALL
USING(created_by_user_id=public.bcc_current_user_id())
WITH CHECK(created_by_user_id=public.bcc_current_user_id());

DROP POLICY IF EXISTS conference_private_invitation_recipient ON public.conference_private_room_invitations;
CREATE POLICY conference_private_invitation_recipient
ON public.conference_private_room_invitations FOR SELECT USING(
  invited_user_id=public.bcc_current_user_id()
  OR invited_by_user_id=public.bcc_current_user_id()
);
DROP POLICY IF EXISTS conference_private_invitation_create ON public.conference_private_room_invitations;
CREATE POLICY conference_private_invitation_create
ON public.conference_private_room_invitations FOR INSERT WITH CHECK(
  invited_by_user_id=public.bcc_current_user_id()
  AND invited_user_id<>public.bcc_current_user_id()
  AND status='pending'
  AND accepted_at IS NULL
  AND revoked_at IS NULL
  AND expires_at>now()
  AND EXISTS(
    SELECT 1
    FROM public.conference_private_rooms AS pr
    WHERE pr.id=conference_private_room_invitations.private_room_id
      AND pr.room_id=conference_private_room_invitations.room_id
      AND pr.created_by_user_id=public.bcc_current_user_id()
      AND pr.revoked_at IS NULL
  )
  AND EXISTS(
    SELECT 1
    FROM public.users AS u
    WHERE u.id=conference_private_room_invitations.invited_user_id
      AND u.status='active'
      AND u.email_verified_at IS NOT NULL
  )
  AND (
    conference_private_room_invitations.invited_admission_id IS NULL
    OR EXISTS(
      SELECT 1
      FROM public.conference_admissions AS ca
      WHERE ca.id=conference_private_room_invitations.invited_admission_id
        AND ca.room_id=conference_private_room_invitations.room_id
        AND ca.user_id=conference_private_room_invitations.invited_user_id
        AND ca.status='admitted'
    )
  )
);
DROP POLICY IF EXISTS conference_private_invitation_answer ON public.conference_private_room_invitations;
CREATE POLICY conference_private_invitation_answer
ON public.conference_private_room_invitations FOR UPDATE
USING(
  invited_user_id=public.bcc_current_user_id()
  AND status='pending'
  AND expires_at>now()
  AND revoked_at IS NULL
)
WITH CHECK(
  invited_user_id=public.bcc_current_user_id()
  AND status IN ('accepted','declined')
  AND expires_at>now()
  AND revoked_at IS NULL
);
DROP POLICY IF EXISTS conference_private_invitation_revoke ON public.conference_private_room_invitations;
CREATE POLICY conference_private_invitation_revoke
ON public.conference_private_room_invitations FOR UPDATE
USING(
  invited_by_user_id=public.bcc_current_user_id()
  AND status='pending'
  AND expires_at>now()
  AND revoked_at IS NULL
)
WITH CHECK(
  invited_by_user_id=public.bcc_current_user_id()
  AND status='revoked'
  AND revoked_at IS NOT NULL
);

DROP POLICY IF EXISTS conference_private_member_member ON public.conference_private_room_members;
CREATE POLICY conference_private_member_member
ON public.conference_private_room_members FOR SELECT USING(
  user_id=public.bcc_current_user_id()
  OR EXISTS(
    SELECT 1
    FROM public.conference_private_rooms AS pr
    WHERE pr.id=conference_private_room_members.private_room_id
      AND pr.room_id=conference_private_room_members.room_id
      AND pr.created_by_user_id=public.bcc_current_user_id()
  )
);
DROP POLICY IF EXISTS conference_private_member_insert ON public.conference_private_room_members;
CREATE POLICY conference_private_member_insert
ON public.conference_private_room_members FOR INSERT WITH CHECK(
  user_id=public.bcc_current_user_id()
  AND EXISTS(
    SELECT 1
    FROM public.conference_private_room_invitations AS i
    WHERE i.id=conference_private_room_members.invitation_id
      AND i.private_room_id=conference_private_room_members.private_room_id
      AND i.room_id=conference_private_room_members.room_id
      AND i.invited_user_id=conference_private_room_members.user_id
      AND i.status='accepted'
      AND i.accepted_at IS NOT NULL
      AND i.expires_at>now()
      AND i.revoked_at IS NULL
  )
);
DROP POLICY IF EXISTS conference_private_member_revoke ON public.conference_private_room_members;
CREATE POLICY conference_private_member_revoke
ON public.conference_private_room_members FOR UPDATE
USING(
  user_id=public.bcc_current_user_id()
  OR EXISTS(
    SELECT 1
    FROM public.conference_private_rooms AS pr
    WHERE pr.id=conference_private_room_members.private_room_id
      AND pr.room_id=conference_private_room_members.room_id
      AND pr.created_by_user_id=public.bcc_current_user_id()
  )
)
WITH CHECK(revoked_at IS NOT NULL);

DROP POLICY IF EXISTS conference_calls_select ON public.conference_call_sessions;
CREATE POLICY conference_calls_select
ON public.conference_call_sessions FOR SELECT USING(
  caller_admission_id=public.bcc_current_admission_id()
  OR callee_admission_id=public.bcc_current_admission_id()
  OR caller_user_id=public.bcc_current_user_id()
  OR callee_user_id=public.bcc_current_user_id()
  OR public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
);
DROP POLICY IF EXISTS conference_calls_insert ON public.conference_call_sessions;
CREATE POLICY conference_calls_insert
ON public.conference_call_sessions FOR INSERT WITH CHECK(
  caller_admission_id=public.bcc_current_admission_id()
  AND caller_admission_id<>callee_admission_id
  AND caller_user_id=public.bcc_current_user_id()
  AND caller_user_id IS DISTINCT FROM callee_user_id
  AND public.bcc_is_admitted(room_id,caller_admission_id)
  AND public.bcc_is_admitted(room_id,callee_admission_id)
  AND public.bcc_group_permission(room_id,'can_call')
);
DROP POLICY IF EXISTS conference_calls_update ON public.conference_call_sessions;
CREATE POLICY conference_calls_update
ON public.conference_call_sessions FOR UPDATE
USING(
  caller_admission_id=public.bcc_current_admission_id()
  OR callee_admission_id=public.bcc_current_admission_id()
)
WITH CHECK(
  caller_admission_id=public.bcc_current_admission_id()
  OR callee_admission_id=public.bcc_current_admission_id()
);

DROP POLICY IF EXISTS conference_interactions_select ON public.conference_interactions;
CREATE POLICY conference_interactions_select
ON public.conference_interactions FOR SELECT USING(
  public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
  OR (
    status IN ('open','closed','published')
    AND EXISTS(
      SELECT 1
      FROM public.conference_interaction_eligibility AS e
      WHERE e.interaction_id=conference_interactions.id
        AND e.room_id=conference_interactions.room_id
        AND e.revoked_at IS NULL
        AND e.admission_id=public.bcc_current_admission_id()
    )
  )
);
DROP POLICY IF EXISTS conference_interactions_moderator_write ON public.conference_interactions;
CREATE POLICY conference_interactions_moderator_write
ON public.conference_interactions FOR ALL
USING(public.bcc_is_room_moderator(room_id,public.bcc_current_user_id()))
WITH CHECK(created_by_user_id=public.bcc_current_user_id()
  AND public.bcc_is_room_moderator(room_id,public.bcc_current_user_id()));

DROP POLICY IF EXISTS conference_interaction_eligibility_select ON public.conference_interaction_eligibility;
CREATE POLICY conference_interaction_eligibility_select
ON public.conference_interaction_eligibility FOR SELECT USING(
  public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
  OR admission_id=public.bcc_current_admission_id()
);
DROP POLICY IF EXISTS conference_interaction_eligibility_moderator_write ON public.conference_interaction_eligibility;
CREATE POLICY conference_interaction_eligibility_moderator_write
ON public.conference_interaction_eligibility FOR ALL
USING(public.bcc_is_room_moderator(room_id,public.bcc_current_user_id()))
WITH CHECK(granted_by_user_id=public.bcc_current_user_id()
  AND public.bcc_is_room_moderator(room_id,public.bcc_current_user_id()));

DROP POLICY IF EXISTS conference_interaction_responses_select ON public.conference_interaction_responses;
CREATE POLICY conference_interaction_responses_select
ON public.conference_interaction_responses FOR SELECT USING(
  admission_id=public.bcc_current_admission_id()
  OR public.bcc_is_room_moderator(room_id,public.bcc_current_user_id())
);
DROP POLICY IF EXISTS conference_interaction_responses_insert ON public.conference_interaction_responses;
CREATE POLICY conference_interaction_responses_insert
ON public.conference_interaction_responses FOR INSERT WITH CHECK(
  admission_id=public.bcc_current_admission_id()
  AND EXISTS(
    SELECT 1
    FROM public.conference_interactions AS i
    JOIN public.conference_interaction_eligibility AS e
      ON e.interaction_id=i.id
     AND e.room_id=i.room_id
    WHERE i.id=conference_interaction_responses.interaction_id
      AND i.room_id=conference_interaction_responses.room_id
      AND i.status='open'
      AND e.id=conference_interaction_responses.eligibility_id
      AND e.room_id=conference_interaction_responses.room_id
      AND e.admission_id=conference_interaction_responses.admission_id
      AND e.revoked_at IS NULL
      AND e.consumed_at IS NULL
  )
);

CREATE OR REPLACE FUNCTION public.bcc_can_approve_media(target_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$ SELECT EXISTS (
  SELECT 1 FROM public.platform_roles AS pr
  JOIN public.users AS u ON u.id=pr.user_id
  WHERE pr.user_id=target_user_id
    AND pr.role IN ('tv_director','super_admin')
    AND pr.revoked_at IS NULL
    AND u.status='active'
) $$;
REVOKE ALL ON FUNCTION public.bcc_can_approve_media(uuid) FROM PUBLIC;

DROP POLICY IF EXISTS media_assets_owner ON public.media_assets;
CREATE POLICY media_assets_owner
ON public.media_assets FOR ALL
USING(owner_user_id=public.bcc_current_user_id()
  OR public.bcc_can_approve_media(public.bcc_current_user_id()))
WITH CHECK(owner_user_id=public.bcc_current_user_id()
  OR (
    public.bcc_can_approve_media(public.bcc_current_user_id())
    AND owner_user_id<>public.bcc_current_user_id()
  ));

DROP POLICY IF EXISTS media_playlists_owner ON public.media_playlists;
CREATE POLICY media_playlists_owner
ON public.media_playlists FOR ALL
USING(owner_user_id=public.bcc_current_user_id())
WITH CHECK(owner_user_id=public.bcc_current_user_id());

DROP POLICY IF EXISTS media_playlist_items_owner ON public.media_playlist_items;
CREATE POLICY media_playlist_items_owner
ON public.media_playlist_items FOR ALL
USING(EXISTS(
  SELECT 1 FROM public.media_playlists AS p
  WHERE p.id=playlist_id
    AND p.owner_user_id=public.bcc_current_user_id()
))
WITH CHECK(EXISTS(
  SELECT 1 FROM public.media_playlists AS p
  WHERE p.id=playlist_id
    AND p.owner_user_id=public.bcc_current_user_id()
));

DROP POLICY IF EXISTS television_schedules_owner ON public.television_schedules;
CREATE POLICY television_schedules_owner
ON public.television_schedules FOR ALL
USING(owner_user_id=public.bcc_current_user_id()
  OR public.bcc_can_approve_media(public.bcc_current_user_id()))
WITH CHECK(owner_user_id=public.bcc_current_user_id());

DROP POLICY IF EXISTS television_playout_runs_owner ON public.television_playout_runs;
CREATE POLICY television_playout_runs_owner
ON public.television_playout_runs FOR SELECT USING(
  EXISTS(
    SELECT 1 FROM public.television_schedules AS s
    WHERE s.id=schedule_id
      AND s.owner_user_id=public.bcc_current_user_id()
  )
);
DROP POLICY IF EXISTS television_playout_runs_worker_insert ON public.television_playout_runs;
CREATE POLICY television_playout_runs_worker_insert
ON public.television_playout_runs FOR INSERT WITH CHECK(
  output_owner='bcc-playout-worker'
  AND EXISTS(
    SELECT 1 FROM public.television_schedules AS s
    WHERE s.id=schedule_id
      AND s.status='approved'
  )
);
DROP POLICY IF EXISTS television_playout_runs_worker_update ON public.television_playout_runs;
CREATE POLICY television_playout_runs_worker_update
ON public.television_playout_runs FOR UPDATE
USING(output_owner='bcc-playout-worker')
WITH CHECK(output_owner='bcc-playout-worker');

CREATE OR REPLACE FUNCTION public.bcc_private_invitation_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF TG_OP='UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.private_room_id IS DISTINCT FROM OLD.private_room_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.invited_user_id IS DISTINCT FROM OLD.invited_user_id
    OR NEW.invited_admission_id IS DISTINCT FROM OLD.invited_admission_id
    OR NEW.invited_by_user_id IS DISTINCT FROM OLD.invited_by_user_id
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Private invitation ownership and targets are immutable';
  END IF;
  IF NEW.status NOT IN ('accepted','declined','revoked','pending','expired') THEN
    RAISE EXCEPTION 'Invalid private invitation status';
  END IF;
  IF NEW.status='accepted' THEN
    NEW.accepted_at:=COALESCE(NEW.accepted_at,now());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conference_private_invitation_guard_trg ON public.conference_private_room_invitations;
CREATE TRIGGER conference_private_invitation_guard_trg
BEFORE UPDATE ON public.conference_private_room_invitations
FOR EACH ROW EXECUTE FUNCTION public.bcc_private_invitation_guard();

CREATE OR REPLACE FUNCTION public.bcc_private_member_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF TG_OP='UPDATE' AND (
    NEW.private_room_id IS DISTINCT FROM OLD.private_room_id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.admission_id IS DISTINCT FROM OLD.admission_id
    OR NEW.device_id IS DISTINCT FROM OLD.device_id
    OR NEW.invitation_id IS DISTINCT FROM OLD.invitation_id
    OR NEW.public_identity_key IS DISTINCT FROM OLD.public_identity_key
    OR NEW.public_prekey IS DISTINCT FROM OLD.public_prekey
    OR NEW.key_fingerprint IS DISTINCT FROM OLD.key_fingerprint
    OR NEW.joined_at IS DISTINCT FROM OLD.joined_at
  ) THEN
    RAISE EXCEPTION 'Private membership identities and public keys are immutable';
  END IF;
  IF NEW.revoked_at IS NOT NULL AND NEW.revoked_at<OLD.joined_at THEN
    RAISE EXCEPTION 'Invalid private membership revocation time';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conference_private_member_guard_trg ON public.conference_private_room_members;
CREATE TRIGGER conference_private_member_guard_trg
BEFORE UPDATE ON public.conference_private_room_members
FOR EACH ROW EXECUTE FUNCTION public.bcc_private_member_guard();

CREATE OR REPLACE FUNCTION public.bcc_call_session_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
DECLARE
  actor_admission uuid:=public.bcc_current_admission_id();
  actor_user uuid:=public.bcc_current_user_id();
  retention_worker boolean:=session_user='bcc_retention_worker';
  locked_user uuid;
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.status<>'ringing'
       OR NEW.answered_at IS NOT NULL
       OR NEW.ended_at IS NOT NULL
       OR NEW.expires_at_history IS NOT NULL
       OR NEW.expires_at<=now() THEN
      RAISE EXCEPTION 'Calls must begin in a valid ringing state';
    END IF;
    IF actor_admission IS NULL
       OR actor_user IS NULL
       OR NEW.caller_user_id IS NULL
       OR NEW.callee_user_id IS NULL
       OR NEW.caller_user_id=NEW.callee_user_id
       OR NEW.caller_admission_id<>actor_admission
       OR NEW.caller_user_id<>actor_user
       OR NOT EXISTS(
         SELECT 1
         FROM public.conference_admissions AS ca
         WHERE ca.id=NEW.caller_admission_id
           AND ca.room_id=NEW.room_id
           AND ca.user_id=NEW.caller_user_id
           AND ca.status='admitted'
       )
       OR NOT EXISTS(
         SELECT 1
         FROM public.conference_admissions AS ca
         WHERE ca.id=NEW.callee_admission_id
           AND ca.room_id=NEW.room_id
           AND ca.user_id=NEW.callee_user_id
           AND ca.status='admitted'
       )
       OR NOT EXISTS(
         SELECT 1
         FROM public.conference_admissions AS ca
         LEFT JOIN public.conference_permission_overrides AS po
           ON po.room_id=ca.room_id
          AND po.admission_id=ca.id
          AND po.revoked_at IS NULL
         WHERE ca.id=NEW.callee_admission_id
           AND ca.room_id=NEW.room_id
           AND ca.user_id=NEW.callee_user_id
           AND ca.status='admitted'
           AND (
             CASE WHEN po.id IS NOT NULL THEN po.can_call
                  ELSE ca.role IN ('moderator','speaker','participant') END
           )
           AND (
             COALESCE(po.visibility,'visible')<>'invisible'
             OR public.bcc_is_room_moderator(NEW.room_id,actor_user)
           )
           AND (
             ca.role<>'moderator'
             OR public.bcc_is_room_moderator(NEW.room_id,NEW.callee_user_id)
           )
       )
       OR NOT public.bcc_group_permission(NEW.room_id,'can_call') THEN
      RAISE EXCEPTION 'Call participants are not authorized admissions';
    END IF;
    FOR locked_user IN
      SELECT DISTINCT participant.user_id
      FROM unnest(ARRAY[NEW.caller_user_id,NEW.callee_user_id]) AS participant(user_id)
      ORDER BY participant.user_id
    LOOP
      PERFORM pg_advisory_xact_lock(
        hashtextextended('conference-call:' || locked_user::text,0)
      );
    END LOOP;
    IF EXISTS(
      SELECT 1
      FROM public.conference_call_sessions AS c
      WHERE c.status IN ('ringing','accepted')
        AND (c.caller_user_id IN (NEW.caller_user_id,NEW.callee_user_id)
             OR c.callee_user_id IN (NEW.caller_user_id,NEW.callee_user_id))
    ) THEN
      RAISE EXCEPTION 'A call participant already has an active call';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.room_id IS DISTINCT FROM OLD.room_id
     OR NEW.caller_admission_id IS DISTINCT FROM OLD.caller_admission_id
     OR NEW.callee_admission_id IS DISTINCT FROM OLD.callee_admission_id
     OR NEW.caller_user_id IS DISTINCT FROM OLD.caller_user_id
     OR NEW.callee_user_id IS DISTINCT FROM OLD.callee_user_id
     OR NEW.media_mode IS DISTINCT FROM OLD.media_mode
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at THEN
    RAISE EXCEPTION 'Call identities, expiry and media mode are immutable';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF OLD.status='ringing' AND NEW.status='accepted' THEN
      IF actor_admission IS DISTINCT FROM OLD.callee_admission_id
         OR now()>=OLD.expires_at THEN
        RAISE EXCEPTION 'Only the called participant can accept an unexpired call';
      END IF;
      NEW.answered_at:=COALESCE(OLD.answered_at,now());
      NEW.ended_at:=NULL;
      NEW.expires_at_history:=NULL;
    ELSIF OLD.status='ringing' AND NEW.status='rejected' THEN
      IF actor_admission IS DISTINCT FROM OLD.callee_admission_id THEN
        RAISE EXCEPTION 'Only the called participant can reject';
      END IF;
    ELSIF OLD.status='ringing' AND NEW.status='cancelled' THEN
      IF actor_admission IS DISTINCT FROM OLD.caller_admission_id THEN
        RAISE EXCEPTION 'Only the caller can cancel';
      END IF;
    ELSIF OLD.status='ringing' AND NEW.status='expired' THEN
      IF NOT retention_worker OR now()<OLD.expires_at THEN
        RAISE EXCEPTION 'Only retention processing can expire a timed-out call';
      END IF;
    ELSIF OLD.status='accepted' AND NEW.status='ended' THEN
      IF actor_admission IS DISTINCT FROM OLD.caller_admission_id
         AND actor_admission IS DISTINCT FROM OLD.callee_admission_id THEN
        RAISE EXCEPTION 'Only an accepted call participant can end the call';
      END IF;
    ELSE
      RAISE EXCEPTION 'Invalid conference call state transition';
    END IF;

    IF NEW.status IN ('rejected','ended','expired','cancelled') THEN
      NEW.answered_at:=OLD.answered_at;
      NEW.ended_at:=now();
      NEW.expires_at_history:=now()+interval '30 days';
    END IF;
  ELSE
    NEW.answered_at:=OLD.answered_at;
    NEW.ended_at:=OLD.ended_at;
    NEW.expires_at_history:=OLD.expires_at_history;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conference_call_session_guard_trg ON public.conference_call_sessions;
CREATE TRIGGER conference_call_session_guard_trg
BEFORE UPDATE ON public.conference_call_sessions
FOR EACH ROW EXECUTE FUNCTION public.bcc_call_session_guard();

CREATE OR REPLACE FUNCTION public.bcc_transition_conference_call(
  target_call_id uuid,
  target_room_id uuid,
  target_status text
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  current_call record;
  actor_admission uuid:=public.bcc_current_admission_id();
  actor_user uuid:=public.bcc_current_user_id();
  resulting_status text;
BEGIN
  IF session_user<>'bridecity_connect_app' THEN
    RAISE EXCEPTION 'Application call transition identity required';
  END IF;
  IF target_status NOT IN ('accepted','rejected','cancelled','ended') THEN
    RAISE EXCEPTION 'Invalid conference call transition';
  END IF;
  SELECT c.* INTO current_call
  FROM public.conference_call_sessions AS c
  WHERE c.id=target_call_id AND c.room_id=target_room_id
  FOR UPDATE;
  IF current_call IS NULL THEN
    RAISE EXCEPTION 'Conference call not found';
  END IF;
  IF actor_user IS NULL
     OR (actor_user<>current_call.caller_user_id
         AND actor_user<>current_call.callee_user_id)
     OR actor_admission IS NULL THEN
    RAISE EXCEPTION 'Conference call participant identity required';
  END IF;
  UPDATE public.conference_call_sessions
  SET status=target_status
  WHERE id=target_call_id
    AND room_id=target_room_id
    AND status=current_call.status
  RETURNING status INTO resulting_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conference call changed concurrently';
  END IF;
  RETURN resulting_status;
END $$;
REVOKE ALL ON FUNCTION public.bcc_transition_conference_call(uuid,uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.bcc_interaction_lifecycle_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF TG_OP='UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.room_id IS DISTINCT FROM OLD.room_id
    OR NEW.created_by_user_id IS DISTINCT FROM OLD.created_by_user_id
  ) THEN
    RAISE EXCEPTION 'Interaction identity is immutable';
  END IF;
  IF OLD.status='draft' AND NEW.status NOT IN ('open','cancelled') THEN
    RAISE EXCEPTION 'Draft interactions can only open or cancel';
  END IF;
  IF OLD.status='open' AND NEW.status NOT IN ('closed','cancelled') THEN
    RAISE EXCEPTION 'Open interactions can only close or cancel';
  END IF;
  IF OLD.status='closed' AND NEW.status NOT IN ('published','cancelled') THEN
    RAISE EXCEPTION 'Closed interactions can only publish or cancel';
  END IF;
  IF OLD.status IN ('published','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'Terminal interaction status cannot change';
  END IF;
  IF NEW.status='open' THEN NEW.opens_at:=COALESCE(NEW.opens_at,now()); END IF;
  IF NEW.status='closed' THEN NEW.closes_at:=COALESCE(NEW.closes_at,now()); END IF;
  IF NEW.status='published' THEN NEW.published_at:=COALESCE(NEW.published_at,now()); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS conference_interaction_lifecycle_guard_trg ON public.conference_interactions;
CREATE TRIGGER conference_interaction_lifecycle_guard_trg
BEFORE UPDATE ON public.conference_interactions
FOR EACH ROW EXECUTE FUNCTION public.bcc_interaction_lifecycle_guard();

CREATE OR REPLACE FUNCTION public.bcc_submit_interaction_response()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  target_interaction record;
  target_eligibility record;
BEGIN
  SELECT i.* INTO target_interaction
  FROM public.conference_interactions AS i
  WHERE i.id=NEW.interaction_id
    AND i.room_id=NEW.room_id
    AND i.status='open';
  IF target_interaction IS NULL THEN
    RAISE EXCEPTION 'Interaction is not open';
  END IF;
  SELECT e.* INTO target_eligibility
  FROM public.conference_interaction_eligibility AS e
  WHERE e.id=NEW.eligibility_id
    AND e.interaction_id=NEW.interaction_id
    AND e.room_id=NEW.room_id
    AND e.admission_id=NEW.admission_id
    AND e.revoked_at IS NULL
  FOR UPDATE;
  IF target_eligibility IS NULL THEN
    RAISE EXCEPTION 'Eligibility is unavailable';
  END IF;
  IF target_eligibility.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Duplicate response or reassignment';
  END IF;
  IF NEW.admission_id IS NULL
     OR NEW.admission_id<>public.bcc_current_admission_id() THEN
    RAISE EXCEPTION 'Response identity mismatch';
  END IF;
  UPDATE public.conference_interaction_eligibility AS e
  SET consumed_at=now(),
      consumed_response_id=NEW.id
  WHERE e.id=target_eligibility.id
    AND e.revoked_at IS NULL
    AND e.consumed_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Eligibility was consumed concurrently';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.bcc_submit_interaction_response() FROM PUBLIC;
DROP TRIGGER IF EXISTS conference_interaction_response_submit_trg ON public.conference_interaction_responses;
CREATE TRIGGER conference_interaction_response_submit_trg
BEFORE INSERT ON public.conference_interaction_responses
FOR EACH ROW EXECUTE FUNCTION public.bcc_submit_interaction_response();

CREATE OR REPLACE FUNCTION public.bcc_media_asset_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
DECLARE
  actor uuid:=public.bcc_current_user_id();
  approved boolean:=public.bcc_can_approve_media(actor);
BEGIN
  IF TG_OP='UPDATE' AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'Media owner is immutable';
  END IF;
  IF TG_OP='UPDATE'
     AND NEW.approval_status='approved'
     AND OLD.approval_status IS DISTINCT FROM 'approved' THEN
    IF NOT approved THEN RAISE EXCEPTION 'Media approval authority required'; END IF;
    IF actor=NEW.owner_user_id THEN RAISE EXCEPTION 'Media owners cannot approve their own media'; END IF;
    IF NEW.upload_status<>'ready' THEN RAISE EXCEPTION 'Only validated ready media can be approved'; END IF;
  END IF;
  IF TG_OP='UPDATE'
     AND NEW.deleted_at IS NOT NULL
     AND EXISTS(
       SELECT 1 FROM public.media_playlist_items AS pi
       JOIN public.media_playlists AS mp ON mp.id=pi.playlist_id
       JOIN public.television_schedules AS ts
         ON ts.playlist_id=mp.id
       WHERE pi.media_asset_id=NEW.id
         AND ts.status IN ('draft','approved')
         AND (ts.ends_at IS NULL OR ts.ends_at>now())
     ) THEN
    RAISE EXCEPTION 'Scheduled or playlist-referenced media cannot be deleted';
  END IF;
  IF TG_OP='UPDATE'
     AND NEW.upload_status='deleted'
     AND OLD.upload_status IS DISTINCT FROM 'deleted' THEN
    NEW.deleted_at:=COALESCE(NEW.deleted_at,now());
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS media_asset_guard_trg ON public.media_assets;
CREATE TRIGGER media_asset_guard_trg
BEFORE UPDATE ON public.media_assets
FOR EACH ROW EXECUTE FUNCTION public.bcc_media_asset_guard();

CREATE OR REPLACE FUNCTION public.bcc_playlist_item_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
DECLARE
  playlist_owner uuid;
  asset_owner uuid;
BEGIN
  SELECT p.owner_user_id INTO playlist_owner
  FROM public.media_playlists AS p
  WHERE p.id=NEW.playlist_id;
  SELECT m.owner_user_id INTO asset_owner
  FROM public.media_assets AS m
  WHERE m.id=NEW.media_asset_id;
  IF asset_owner IS NULL THEN RAISE EXCEPTION 'Media asset unavailable'; END IF;
  IF playlist_owner IS NULL THEN RAISE EXCEPTION 'Playlist unavailable'; END IF;
  IF playlist_owner<>public.bcc_current_user_id()
     OR asset_owner<>playlist_owner THEN
    RAISE EXCEPTION 'Playlist and media ownership mismatch';
  END IF;
  IF NOT EXISTS(
    SELECT 1 FROM public.media_assets AS m
    WHERE m.id=NEW.media_asset_id
      AND m.upload_status='ready'
      AND m.approval_status='approved'
  ) THEN
    RAISE EXCEPTION 'Only approved ready media can enter playlists';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS media_playlist_item_guard_trg ON public.media_playlist_items;
CREATE TRIGGER media_playlist_item_guard_trg
BEFORE INSERT OR UPDATE ON public.media_playlist_items
FOR EACH ROW EXECUTE FUNCTION public.bcc_playlist_item_guard();

CREATE OR REPLACE FUNCTION public.bcc_schedule_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
BEGIN
  IF NEW.owner_user_id<>public.bcc_current_user_id()
     AND NOT public.bcc_can_approve_media(public.bcc_current_user_id()) THEN
    RAISE EXCEPTION 'Schedule owner mismatch';
  END IF;
  IF NEW.media_asset_id IS NOT NULL
     AND NOT EXISTS(
       SELECT 1 FROM public.media_assets AS m
       WHERE m.id=NEW.media_asset_id
         AND m.owner_user_id=NEW.owner_user_id
         AND m.upload_status='ready'
         AND m.approval_status='approved'
     ) THEN
    RAISE EXCEPTION 'Schedule requires approved ready owned media';
  END IF;
  IF NEW.playlist_id IS NOT NULL
     AND NOT EXISTS(
       SELECT 1 FROM public.media_playlists AS p
       WHERE p.id=NEW.playlist_id
         AND p.owner_user_id=NEW.owner_user_id
         AND p.status='approved'
     ) THEN
    RAISE EXCEPTION 'Schedule requires approved owned playlist';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS television_schedule_guard_trg ON public.television_schedules;
CREATE TRIGGER television_schedule_guard_trg
BEFORE INSERT OR UPDATE ON public.television_schedules
FOR EACH ROW EXECUTE FUNCTION public.bcc_schedule_guard();

CREATE OR REPLACE FUNCTION public.bcc_media_quota_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
DECLARE
  total bigint;
  quota bigint:=10737418240;
BEGIN
  IF TG_OP='UPDATE'
     AND NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id THEN
    RAISE EXCEPTION 'Media owner is immutable';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('media-quota:' || NEW.owner_user_id::text,0)
  );
  IF NEW.deleted_at IS NULL THEN
    SELECT COALESCE(sum(m.byte_size),0) INTO total
    FROM public.media_assets AS m
    WHERE m.owner_user_id=NEW.owner_user_id
    AND m.deleted_at IS NULL
    AND (TG_OP='INSERT' OR m.id<>NEW.id);
    IF COALESCE(total,0)+NEW.byte_size>quota THEN
      RAISE EXCEPTION 'Media storage quota exceeded';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS media_asset_quota_guard_trg ON public.media_assets;
CREATE TRIGGER media_asset_quota_guard_trg
BEFORE INSERT OR UPDATE OF owner_user_id,byte_size,deleted_at ON public.media_assets
FOR EACH ROW EXECUTE FUNCTION public.bcc_media_quota_guard();

CREATE OR REPLACE FUNCTION public.bcc_playout_run_guard()
RETURNS trigger LANGUAGE plpgsql
SET search_path=pg_catalog,public
AS $$
DECLARE
  schedule record;
BEGIN
  IF session_user<>'bcc_playout_worker'
     OR NEW.output_owner<>'bcc-playout-worker' THEN
    RAISE EXCEPTION 'Only the authenticated playout worker can execute television output';
  END IF;
  IF TG_OP='UPDATE' AND (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.schedule_id IS DISTINCT FROM OLD.schedule_id
    OR NEW.media_asset_id IS DISTINCT FROM OLD.media_asset_id
    OR NEW.playlist_id IS DISTINCT FROM OLD.playlist_id
    OR NEW.output_owner IS DISTINCT FROM OLD.output_owner
    OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  ) THEN
    RAISE EXCEPTION 'Playout run identity is immutable';
  END IF;
  IF TG_OP='INSERT' THEN
    SELECT s.* INTO schedule
    FROM public.television_schedules AS s
    WHERE s.id=NEW.schedule_id
      AND s.status='approved';
    IF schedule IS NULL
       OR schedule.media_asset_id IS DISTINCT FROM NEW.media_asset_id
       OR schedule.playlist_id IS DISTINCT FROM NEW.playlist_id THEN
      RAISE EXCEPTION 'Playout run must claim an approved scheduled source';
    END IF;
  END IF;
  IF NEW.status IN ('pending','preloading','on_air') THEN
    IF EXISTS(
      SELECT 1 FROM public.television_playout_runs AS r
      WHERE r.output_owner='bcc-playout-worker'
        AND r.id<>COALESCE(NEW.id,'00000000-0000-0000-0000-000000000000')
        AND r.status IN ('pending','preloading','on_air')
    ) THEN
      RAISE EXCEPTION 'Another playout execution owns the coordinated output';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS television_playout_run_guard_trg ON public.television_playout_runs;
CREATE TRIGGER television_playout_run_guard_trg
BEFORE INSERT OR UPDATE ON public.television_playout_runs
FOR EACH ROW EXECUTE FUNCTION public.bcc_playout_run_guard();

CREATE OR REPLACE FUNCTION public.bcc_claim_playout_run(
  target_schedule_id uuid,
  target_idempotency_key text
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  existing_run uuid;
  new_run uuid:=gen_random_uuid();
BEGIN
  IF session_user<>'bcc_playout_worker' THEN
    RAISE EXCEPTION 'Authenticated playout worker required';
  END IF;
  IF target_idempotency_key IS NULL
     OR char_length(target_idempotency_key)<8
     OR char_length(target_idempotency_key)>200 THEN
    RAISE EXCEPTION 'Invalid playout idempotency key';
  END IF;
  PERFORM pg_advisory_xact_lock(
    hashtextextended('playout-output:coordinated',0)
  );
  SELECT r.id INTO existing_run
  FROM public.television_playout_runs AS r
  WHERE r.schedule_id=target_schedule_id
    AND r.idempotency_key=target_idempotency_key
  FOR UPDATE;
  IF existing_run IS NOT NULL THEN
    RETURN existing_run;
  END IF;
  INSERT INTO public.television_playout_runs(
    id,schedule_id,media_asset_id,playlist_id,output_owner,status,idempotency_key
  )
  SELECT new_run,s.id,s.media_asset_id,s.playlist_id,
         'bcc-playout-worker','pending',target_idempotency_key
  FROM public.television_schedules AS s
  WHERE s.id=target_schedule_id
    AND s.status='approved'
    AND s.starts_at<=now()
    AND (s.ends_at IS NULL OR s.ends_at>now())
  FOR UPDATE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Schedule unavailable or already claimed';
  END IF;
  RETURN new_run;
END $$;
REVOKE ALL ON FUNCTION public.bcc_claim_playout_run(uuid,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.bcc_transition_playout_run(
  target_run_id uuid,
  target_status text,
  target_progress numeric DEFAULT NULL,
  target_error_code text DEFAULT NULL
)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  run record;
BEGIN
  IF session_user<>'bcc_playout_worker' THEN
    RAISE EXCEPTION 'Authenticated playout worker required';
  END IF;
  IF target_status NOT IN ('preloading','on_air','completed','failed','cancelled')
     OR (target_progress IS NOT NULL AND target_progress<0)
     OR (target_error_code IS NOT NULL AND char_length(target_error_code)>100) THEN
    RAISE EXCEPTION 'Invalid playout transition';
  END IF;
  SELECT r.* INTO run
  FROM public.television_playout_runs AS r
  WHERE r.id=target_run_id
  FOR UPDATE;
  IF run IS NULL THEN RAISE EXCEPTION 'Playout run not found'; END IF;
  IF NOT (
    (run.status='pending' AND target_status IN ('preloading','failed','cancelled'))
    OR (run.status='preloading' AND target_status IN ('on_air','failed','cancelled'))
    OR (run.status='on_air' AND target_status IN ('completed','failed','cancelled'))
  ) THEN
    RAISE EXCEPTION 'Invalid playout state transition';
  END IF;
  UPDATE public.television_playout_runs
  SET status=target_status,
      started_at=CASE WHEN target_status='on_air' THEN COALESCE(started_at,now()) ELSE started_at END,
      completed_at=CASE WHEN target_status IN ('completed','failed','cancelled') THEN now() ELSE completed_at END,
      progress_seconds=COALESCE(target_progress,progress_seconds),
      error_code=target_error_code,
      updated_at=now()
  WHERE id=target_run_id;
  RETURN target_status;
END $$;
REVOKE ALL ON FUNCTION public.bcc_transition_playout_run(uuid,text,numeric,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.bcc_retention_cleanup()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public
AS $$
DECLARE
  deleted_count integer:=0;
  affected_count integer:=0;
BEGIN
  IF session_user<>'bcc_retention_worker' THEN
    RAISE EXCEPTION 'Authenticated retention worker required';
  END IF;
  WITH expired AS (
    SELECT m.id
    FROM public.conference_group_messages AS m
    WHERE m.expires_at<=now()
    ORDER BY m.expires_at,m.id
    LIMIT 500
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.conference_group_messages AS m
  USING expired
  WHERE m.id=expired.id;
  GET DIAGNOSTICS deleted_count=ROW_COUNT;

  WITH expired_calls AS (
    SELECT c.id
    FROM public.conference_call_sessions AS c
    WHERE c.status='ringing' AND c.expires_at<=now()
    ORDER BY c.expires_at,c.id
    LIMIT 500
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.conference_call_sessions AS c
  SET status='expired',
      ended_at=COALESCE(c.ended_at,now()),
      expires_at_history=COALESCE(c.expires_at_history,now()+interval '30 days')
  FROM expired_calls
  WHERE c.id=expired_calls.id;

  WITH terminal_calls AS (
    SELECT c.id
    FROM public.conference_call_sessions AS c
    WHERE c.expires_at_history<=now()
      AND c.status IN ('rejected','ended','expired','cancelled')
    ORDER BY c.expires_at_history,c.id
    LIMIT 500
    FOR UPDATE SKIP LOCKED
  )
  DELETE FROM public.conference_call_sessions AS c
  USING terminal_calls
  WHERE c.id=terminal_calls.id;
  GET DIAGNOSTICS affected_count=ROW_COUNT;
  RETURN deleted_count+affected_count;
END $$;
REVOKE ALL ON FUNCTION public.bcc_retention_cleanup() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.bcc_current_admission_id() TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_current_user_id() TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_is_admitted(uuid,uuid) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_is_room_moderator(uuid,uuid) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_group_permission(uuid,text) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_can_approve_media(uuid) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_transition_conference_call(uuid,uuid,text) TO bridecity_connect_app;
GRANT EXECUTE ON FUNCTION public.bcc_claim_playout_run(uuid,text) TO bcc_playout_worker;
GRANT EXECUTE ON FUNCTION public.bcc_transition_playout_run(uuid,text,numeric,text) TO bcc_playout_worker;
GRANT EXECUTE ON FUNCTION public.bcc_retention_cleanup() TO bcc_retention_worker;

GRANT SELECT,INSERT,UPDATE ON public.conference_permission_overrides TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.conference_group_messages TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE ON public.conference_private_rooms TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE ON public.conference_private_room_invitations TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.conference_private_room_members TO bridecity_connect_app;
GRANT SELECT,INSERT ON public.conference_call_sessions TO bridecity_connect_app;
REVOKE UPDATE,DELETE ON public.conference_call_sessions FROM bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE ON public.conference_interactions TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE ON public.conference_interaction_eligibility TO bridecity_connect_app;
GRANT SELECT,INSERT ON public.conference_interaction_responses TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.media_assets TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.media_playlists TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.media_playlist_items TO bridecity_connect_app;
GRANT SELECT,INSERT,UPDATE ON public.television_schedules TO bridecity_connect_app;
REVOKE ALL ON public.television_playout_runs FROM bridecity_connect_app;

INSERT INTO public.bcc_schema_migrations(name,checksum)
VALUES (
  '20261126_073e3_conference_communication_corrected',
  :'MIGRATION_SHA256'
)
ON CONFLICT(name) DO NOTHING;

COMMIT;
