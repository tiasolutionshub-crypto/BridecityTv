import {
  startConferenceBroadcastSession,
  endConferenceBroadcastSession
} from './conference-tv-broadcast-session-service';

import {
  executeConferenceTvSwitch
} from './conference-tv-backend-client';
import {
  withConferenceTvTransitionLock
} from './conference-tv-transition-lock';

export interface ConferenceTvSessionContext {
  moderatorId: string;
  directorId: string;
  roomId: string;
  reporterId: string;
}

export async function startConferenceTvSession(
  context: ConferenceTvSessionContext
): Promise<{
  sessionId: string;
  switchingExecuted: boolean;
}> {
  const {
    moderatorId,
    directorId,
    roomId,
    reporterId
  } = context;

  /*
   * This coordinator is not connected to an API route.
   *
   * The Director identity must come from an authenticated
   * Director session, never from an untrusted request body.
   */

  return withConferenceTvTransitionLock(roomId, async () => {
    const result = await executeConferenceTvSwitch(
      roomId,
      reporterId,
      'take-live'
    );

    if (!result.success || !result.switchingExecuted) {
      throw new Error(
        'Conference television switching not confirmed'
      );
    }

    try {
      const sessionId = await startConferenceBroadcastSession(
        moderatorId,
        directorId,
        roomId
      );

      return {
        sessionId,
        switchingExecuted: true
      };
    } catch (error) {
      /*
       * Attempt to stop this conference reporter if session
       * recording fails after television switching.
       *
       * Failure to stop requires operational reconciliation.
       */
      try {
        await executeConferenceTvSwitch(
          roomId,
          reporterId,
          'stop-live'
        );
      } catch {
        throw new Error(
          'CRITICAL: Session recording failed and television ' +
          'stop could not be confirmed; reconciliation required',
          { cause: error }
        );
      }

      throw error;
    }
  });
}

export async function stopConferenceTvSession(
  roomId: string,
  reporterId: string
): Promise<{
  endedSessions: number;
  switchingExecuted: boolean;
}> {
  return withConferenceTvTransitionLock(roomId, async () => {
    const result = await executeConferenceTvSwitch(
      roomId,
      reporterId,
      'stop-live'
    );

    if (!result.success || !result.switchingExecuted) {
      throw new Error(
        'Conference television stop not confirmed'
      );
    }

    const endedSessions = await endConferenceBroadcastSession(
      roomId
    );

    return {
      endedSessions,
      switchingExecuted: true
    };
  });
}
