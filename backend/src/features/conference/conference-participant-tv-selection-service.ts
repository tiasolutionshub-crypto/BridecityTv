import { db } from '../../shared/database';
import { requireTvDirector } from './tv-director-authorization';
import { hasParticipantTvConsent } from './conference-participant-tv-consent-service';

export class ParticipantTvSelectionError extends Error {
  constructor(
    message: string,
    readonly statusCode: number
  ) {
    super(message);
    this.name = 'ParticipantTvSelectionError';
  }
}

export async function verifyParticipantTvSelection(
  directorId: string,
  roomId: string,
  broadcastSessionId: string,
  participantId: string
): Promise<boolean> {
  // Director authorization must succeed first.
  await requireTvDirector(directorId);

  // The exact active broadcast session must belong to
  // this Director and this conference room.
  const session = await db.query(
    `SELECT 1
     FROM public.broadcast_sessions bs
     JOIN public.broadcast_requests br
       ON br.id = bs.request_id
     JOIN public.broadcast_authorizations ba
       ON ba.request_id = br.id
     JOIN public.conference_rooms cr
       ON cr.programme_id = br.programme_id
     WHERE bs.id = $1
       AND bs.director_id = $2
       AND cr.id = $3
       AND cr.status = 'open'
       AND br.status = 'approved'
       AND ba.revoked_at IS NULL
       AND ba.notes = 'conference-room:' || cr.id::text
       AND bs.ended_at IS NULL
     LIMIT 1`,
    [broadcastSessionId, directorId, roomId]
  );

  if (session.rows.length !== 1) {
    throw new ParticipantTvSelectionError(
      'Active authorized broadcast session not found',
      403
    );
  }

  // Participant consent must be explicitly granted
  // for the exact active session and room.
  const consent = await hasParticipantTvConsent(
    participantId,
    roomId,
    broadcastSessionId
  );

  if (!consent) {
    throw new ParticipantTvSelectionError(
      'Participant has not granted television consent',
      403
    );
  }

  return true;
}
