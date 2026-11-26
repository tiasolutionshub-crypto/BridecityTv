import { readFile } from 'node:fs/promises';

export interface ConferenceTvRevocationContext {
  roomId: string;
  broadcastSessionId: string;
  participantId?: string;
}

export interface ConferenceTvRevocationResult {
  revokedTokens: number;
  disconnectedReporters: number;
}

export async function revokeConferenceTvAdmission(
  context: ConferenceTvRevocationContext
): Promise<ConferenceTvRevocationResult> {
  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error('Development TV integration not configured');
  }

  const uuidPattern =
    /^[0-9a-f-]{36}$/i;

  if (
    !uuidPattern.test(context.roomId) ||
    !uuidPattern.test(context.broadcastSessionId) ||
    (
      context.participantId !== undefined &&
      (
        typeof context.participantId !== 'string' ||
        !context.participantId.trim() ||
        context.participantId.length > 256
      )
    )
  ) {
    throw new Error('Invalid TV revocation context');
  }

  const url = new URL(
    '/internal/conference-tv/revoke-admission',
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
    body: JSON.stringify(context),
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(
      'Development TV revocation rejected: HTTP ' +
      response.status
    );
  }

  const result: unknown = await response.json();

  if (
    !result ||
    typeof result !== 'object' ||
    !('status' in result) ||
    result.status !== 'success' ||
    !('revokedTokens' in result) ||
    typeof result.revokedTokens !== 'number' ||
    !Number.isSafeInteger(result.revokedTokens) ||
    result.revokedTokens < 0 ||
    !('disconnectedReporters' in result) ||
    typeof result.disconnectedReporters !== 'number' ||
    !Number.isSafeInteger(result.disconnectedReporters) ||
    result.disconnectedReporters < 0
  ) {
    throw new Error('Invalid development TV revocation response');
  }

  return {
    revokedTokens: result.revokedTokens,
    disconnectedReporters: result.disconnectedReporters
  };
}
