import { readFile } from 'node:fs/promises';

export type ConferenceTvSwitchAction =
  | 'take-live'
  | 'stop-live';

export interface ConferenceTvSwitchResult {
  success: boolean;
  switchingExecuted: boolean;
  action: ConferenceTvSwitchAction;
  reporterId: string;
  message?: string;
}

export async function executeConferenceTvSwitch(
  roomId: string,
  reporterId: string,
  action: ConferenceTvSwitchAction,
  broadcastSessionId?: string,
  participantId?: string
): Promise<ConferenceTvSwitchResult> {
  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error('Development TV integration not configured');
  }

  const url = new URL('/internal/conference-tv/control', baseUrl);

  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'bridecity-tv-conference-dev-585o' ||
    url.port !== '3205'
  ) {
    throw new Error('Unexpected development TV destination');
  }

  const secret = (await readFile(secretFile, 'utf8')).trim();

  if (secret.length < 32) {
    throw new Error('Invalid development TV authentication secret');
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-conference-tv-secret': secret
    },
    body: JSON.stringify({
      roomId,
      reporterId,
      action,
        ...(action === 'take-live'
          ? { broadcastSessionId, participantId }
          : {})
    }),
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(
      'Development TV rejected switching request: HTTP ' +
      response.status
    );
  }

  const result: unknown = await response.json();

  if (
    !result ||
    typeof result !== 'object' ||
    !('status' in result) ||
    result.status !== 'success' ||
    !('switchingExecuted' in result) ||
    result.switchingExecuted !== true ||
    !('action' in result) ||
    result.action !== action ||
    !('reporterId' in result) ||
    result.reporterId !== reporterId
  ) {
    throw new Error('Invalid development TV switching response');
  }

  return {
    success: true,
    switchingExecuted: true,
    action,
    reporterId,
    message:
      'Conference television switching completed'
  };
}
