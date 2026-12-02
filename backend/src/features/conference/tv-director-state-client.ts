/**
 * Bride City Connect V2
 * Authenticated development TV Director state client.
 */

import { readFile } from 'node:fs/promises';

export interface TvDirectorReporter {
  id: string;
  name: string;
  ready: boolean;
}

export interface TvDirectorState {
  onAir: string | null;
  previewId: string | null;
  directorOnline: boolean;
  reporters: TvDirectorReporter[];
}

export async function fetchTvDirectorState():
  Promise<TvDirectorState> {

  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error('Development TV integration not configured');
  }

  const url = new URL(
    '/internal/conference-tv/director-state',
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
    method: 'GET',
    headers: {
      'x-conference-tv-secret': secret
    },
    signal: AbortSignal.timeout(5000)
  });

  if (!response.ok) {
    throw new Error(
      'Development TV Director state request failed: HTTP ' +
      response.status
    );
  }

  const data: unknown = await response.json();

  if (
    !data ||
    typeof data !== 'object' ||
    !('status' in data) ||
    data.status !== 'success' ||
    !('reporters' in data) ||
    !Array.isArray(data.reporters) ||
    !('onAir' in data) ||
    !('previewId' in data) ||
    !('directorOnline' in data)
  ) {
    throw new Error('Invalid Director state response');
  }

  const state = data as {
    onAir: unknown;
    previewId: unknown;
    directorOnline: unknown;
    reporters: unknown[];
  };

  if (
    !(state.onAir === null || typeof state.onAir === 'string') ||
    !(state.previewId === null ||
      typeof state.previewId === 'string') ||
    typeof state.directorOnline !== 'boolean' ||
    !state.reporters.every(item =>
      item !== null &&
      typeof item === 'object' &&
      'id' in item &&
      typeof item.id === 'string' &&
      'name' in item &&
      typeof item.name === 'string' &&
      'ready' in item &&
      typeof item.ready === 'boolean'
    )
  ) {
    throw new Error('Malformed Director state data');
  }

  return {
    onAir: state.onAir,
    previewId: state.previewId,
    directorOnline: state.directorOnline,
    reporters: state.reporters as TvDirectorReporter[]
  };
}
