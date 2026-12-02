import { db } from '../../shared/database';

export class ConferenceAdmissionError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string
  ) {
    super(message);
    this.name = 'ConferenceAdmissionError';
  }
}

export async function requestConferenceAdmission(
  userId: string,
  roomId: string,
  displayName: string
): Promise<{ id: string; status: string }> {
  const client = await db.connect();

  try {
    await client.query('BEGIN');

    const roomResult = await client.query<{
      programme_id: string;
      visibility: string;
      access_policy: string;
      admission_policy: string;
      capacity: number | null;
      room_status: string;
      session_status: string;
      starts_at: Date;
      ends_at: Date;
    }>(
      `SELECT cr.programme_id,
              p.visibility,
              p.access_policy,
              p.admission_policy,
              p.capacity,
              cr.status AS room_status,
              ps.status AS session_status,
              ps.starts_at,
              ps.ends_at
       FROM public.conference_rooms cr
       JOIN public.programmes p
         ON p.id = cr.programme_id
       JOIN public.programme_sessions ps
         ON ps.id = cr.programme_session_id
        AND ps.programme_id = p.id
       WHERE cr.id = $1
         AND p.status = 'published'
       FOR UPDATE OF p, cr, ps`,
      [roomId]
    );

    const room = roomResult.rows[0];

    if (!room) {
      throw new ConferenceAdmissionError(
        404, 'Conference unavailable'
      );
    }

    let acceptedInvitation = false;
    if (room.access_policy === 'invite_only') {
      const invitation = await client.query(
        `SELECT 1
         FROM public.invitations
         WHERE programme_id = $1
           AND intended_user_id = $2
           AND status = 'accepted'
           AND accepted_at IS NOT NULL
         LIMIT 1`,
        [room.programme_id, userId]
      );
      acceptedInvitation = invitation.rowCount === 1;
    }

    const startsAt = new Date(room.starts_at).getTime();
    const endsAt = new Date(room.ends_at).getTime();
    const isLive =
      room.room_status === 'open' &&
      room.session_status === 'live' &&
      startsAt <= Date.now() &&
      endsAt > Date.now();
    const isScheduledRegistrationWindow =
      room.room_status === 'closed' &&
      room.session_status === 'scheduled' &&
      startsAt > Date.now();
    const isRegistrationWindow =
      isScheduledRegistrationWindow &&
      (
        (
          room.visibility === 'public' &&
          room.access_policy === 'registration'
        ) ||
        (
          room.access_policy === 'invite_only' &&
          acceptedInvitation
        )
      );

    if (!isLive && !isRegistrationWindow) {
      throw new ConferenceAdmissionError(
        409,
        'Registration is available before the scheduled start, or admission is available while the conference is live'
      );
    }

    if (room.access_policy === 'invite_only') {
      if (!acceptedInvitation) {
        throw new ConferenceAdmissionError(
          403, 'Accepted invitation required'
        );
      }
    } else if (
      room.access_policy !== 'registration' &&
      room.access_policy !== 'open_guest'
    ) {
      throw new ConferenceAdmissionError(
        403, 'Unsupported conference access policy'
      );
    }

    const automatic = room.admission_policy === 'automatic';

    if (!automatic && room.admission_policy !== 'waiting_room') {
      throw new ConferenceAdmissionError(
        403, 'Unsupported admission policy'
      );
    }

    const existing = await client.query<{
      id: string;
      status: string;
    }>(
      `SELECT id, status
       FROM public.conference_admissions
       WHERE room_id = $1
         AND user_id = $2
       FOR UPDATE`,
      [roomId, userId]
    );

    let admission: { id: string; status: string };

    if (existing.rows.length > 0) {
      admission = existing.rows[0]!;

      if (
        admission.status !== 'waiting' &&
        admission.status !== 'admitted'
      ) {
        throw new ConferenceAdmissionError(
          409, 'Previous admission decision requires moderator review'
        );
      }

      if (automatic && admission.status === 'waiting') {
        const updated = await client.query<{
          id: string;
          status: string;
        }>(
          `UPDATE public.conference_admissions
           SET status = 'admitted',
               decided_at = NOW()
           WHERE id = $1
           RETURNING id, status`,
          [admission.id]
        );

        admission = updated.rows[0]!;
      }
    } else {
      if (room.capacity !== null) {
        const activeAdmissions = await client.query<{
          count: string;
        }>(
          `SELECT COUNT(*)::text AS count
           FROM public.conference_admissions
           WHERE room_id = $1
             AND role <> 'moderator'
             AND status IN ('waiting', 'admitted')`,
          [roomId]
        );
        if (
          BigInt(activeAdmissions.rows[0]?.count ?? '0') >=
          BigInt(room.capacity)
        ) {
          throw new ConferenceAdmissionError(
            409,
            'Programme registration is full'
          );
        }
      }

      const created = await client.query<{
        id: string;
        status: string;
      }>(
        `INSERT INTO public.conference_admissions (
           room_id, user_id, display_name, role, status
         )
         VALUES ($1, $2, $3, 'participant', $4)
         RETURNING id, status`,
        [
          roomId,
          userId,
          displayName,
          automatic ? 'admitted' : 'waiting'
        ]
      );

      admission = created.rows[0]!;
    }

    if (admission.status === 'admitted') {
      await client.query(
        `INSERT INTO public.conference_media_permissions (
           admission_id,
           can_publish_audio,
           can_publish_video,
           can_share_screen,
           can_send_data
         )
         VALUES ($1, true, true, false, true)
         ON CONFLICT (admission_id) DO NOTHING`,
        [admission.id]
      );
    }

    await client.query('COMMIT');
    return admission;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
