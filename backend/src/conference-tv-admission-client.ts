import { readFile } from 'node:fs/promises';

export interface ConferenceTvAdmission {
  admissionToken: string;
  expiresInSeconds: number;
}

export async function requestConferenceTvAdmission(
  roomId: string,
  broadcastSessionId: string,
  participantId: string
): Promise<ConferenceTvAdmission> {
  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error('Development TV integration not configured');
  }

  const url = new URL(
    '/internal/conference-tv/admission',
    baseUrl
  );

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
      broadcastSessionId,
      participantId
    }),
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(
      'Development TV admission rejected: HTTP ' +
      response.status
    );
  }

  const result: unknown = await response.json();

  if (
    !result ||
    typeof result !== 'object' ||
    !('status' in result) ||
    result.status !== 'success' ||
    !('roomId' in result) ||
    result.roomId !== roomId ||
    !('admissionToken' in result) ||
    typeof result.admissionToken !== 'string' ||
    !/^[0-9a-f]{64}$/.test(result.admissionToken) ||
    !('expiresInSeconds' in result) ||
    result.expiresInSeconds !== 120
  ) {
    throw new Error('Invalid development TV admission response');
  }

  return {
    admissionToken: result.admissionToken,
    expiresInSeconds: result.expiresInSeconds
  };
}
