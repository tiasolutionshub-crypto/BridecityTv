/**
 * Bride City Connect V2
 * Development-only TV Director admission client.
 */

import { readFile } from 'node:fs/promises';

export interface TvDirectorAdmission {
  token: string;
  expiresInSeconds: number;
}

export async function requestTvDirectorAdmission():
  Promise<TvDirectorAdmission> {

  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error(
      'Development TV integration not configured'
    );
  }

  const url = new URL(
    '/internal/conference-tv/director-admission',
    baseUrl
  );

  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'bridecity-tv-conference-dev-585o' ||
    url.port !== '3205'
  ) {
    throw new Error(
      'Unexpected development TV destination'
    );
  }

  const secret = (
    await readFile(secretFile, 'utf8')
  ).trim();

  if (secret.length < 32) {
    throw new Error(
      'Invalid development TV authentication secret'
    );
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'x-conference-tv-secret': secret
    },
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(
      'Director admission request failed: HTTP ' +
      response.status
    );
  }

  const data: unknown = await response.json();

  if (
    !data ||
    typeof data !== 'object' ||
    !('status' in data) ||
    data.status !== 'success' ||
    !('token' in data) ||
    typeof data.token !== 'string' ||
    !/^[0-9a-f]{64}$/.test(data.token) ||
    !('expiresInSeconds' in data) ||
    data.expiresInSeconds !== 120
  ) {
    throw new Error(
      'Invalid Director admission response'
    );
  }

  return {
    token: data.token,
    expiresInSeconds: data.expiresInSeconds
  };
}
