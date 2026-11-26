/**
 * Bride City Connect V2
 * Authenticated development TV Director control client.
 */

import { readFile } from 'node:fs/promises';
import { withConferenceTvOutputLock } from './conference-tv-transition-lock';

export interface TvDirectorCallResult {
  status: 'success';
  action: 'call' | 'preview' | 'take-live' | 'stop-live';
  reporterId: string;
  message: string;
}

type TvOutputLock = <T>(operation: () => Promise<T>) => Promise<T>;

export async function callTvDirectorReporter(
  reporterId: string,
  action: 'call' | 'preview' | 'take-live' | 'stop-live' = 'call',
  options: {
    fetcher?: typeof fetch;
    withOutputLock?: TvOutputLock;
  } = {}
): Promise<TvDirectorCallResult> {

  if (
    typeof reporterId !== 'string' ||
    reporterId.length === 0 ||
    reporterId.length > 128
  ) {
    throw new Error('Invalid reporter ID');
  }

  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new Error('Development TV integration not configured');
  }

  const url = new URL(
    '/internal/conference-tv/director-control',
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

  const performControl = async (): Promise<TvDirectorCallResult> => {
    const fetcher = options.fetcher ?? fetch;
    const response = await fetcher(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-conference-tv-secret': secret
      },
      body: JSON.stringify({
        action,
        reporterId
      }),
      signal: AbortSignal.timeout(5000)
    });

    if (!response.ok) {
      throw new Error(
        'Development TV Director CALL rejected: HTTP ' +
        response.status
      );
    }

    const data: unknown = await response.json();

    if (
      !data ||
      typeof data !== 'object' ||
      !('status' in data) ||
      data.status !== 'success' ||
      !('action' in data) ||
      data.action !== action ||
      !('reporterId' in data) ||
      data.reporterId !== reporterId
    ) {
      throw new Error('Invalid Director CALL response');
    }

    return {
      status: 'success',
      action,
      reporterId,
      message: action === 'preview'
        ? 'Director preview selected'
        : action === 'take-live'
          ? 'Director transmission started'
          : action === 'stop-live'
            ? 'Director transmission stopped'
            : 'Director call sent'
    };
  };

  if (action === 'take-live' || action === 'stop-live') {
    const withOutputLock = options.withOutputLock ??
      (operation => withConferenceTvOutputLock(operation));
    return withOutputLock(performControl);
  }

  return performControl();
}
