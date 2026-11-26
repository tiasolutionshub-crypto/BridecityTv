import {
  startConferenceBroadcastSession,
  endConferenceBroadcastSession
} from './conference-tv-broadcast-session-service';

import {
  requireConferenceTvEligibility
} from './conference-tv-authorization';

import {
  requireTvDirector
} from './tv-director-authorization';

/**
 * Prepare an authorized broadcast session without
 * switching any television reporter on air.
 *
 * Development only.
 *
 * The caller must obtain moderatorId and directorId
 * from authenticated, independently authorized sessions.
 */
export async function prepareConferenceBroadcastSession(
  moderatorId: string,
  directorId: string,
  roomId: string
): Promise<{ broadcastSessionId: string }> {
  await requireConferenceTvEligibility(
    moderatorId,
    roomId
  );

  await requireTvDirector(directorId);

  const broadcastSessionId =
    await startConferenceBroadcastSession(
      moderatorId,
      directorId,
      roomId
    );

  return { broadcastSessionId };
}

/**
 * End a recorded broadcast session.
 *
 * This must be invoked only after television transmission
 * has been confirmed stopped.
 */
export async function finalizeConferenceBroadcastSession(
  roomId: string
): Promise<{ endedSessions: number }> {
  const endedSessions =
    await endConferenceBroadcastSession(roomId);

  return { endedSessions };
}
