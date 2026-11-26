import { readFile } from 'node:fs/promises';
import {
  isConferenceTvTransitionRequest,
  type ConferenceTvTransitionStatus
} from './conference-tv-transition-contract';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class ConferenceTvTransitionClientError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly outcomeUnknown = false
  ) {
    super(message);
    this.name = 'ConferenceTvTransitionClientError';
  }
}

export interface ConferenceTvTransitionResult {
  success: true;
  switchingExecuted: boolean;
  action: 'prepare-switch' | 'commit-switch' | 'cancel-switch';
  roomId: string;
  reporterId: string;
  transitionId: string;
  transitionStatus: ConferenceTvTransitionStatus;
}

type ConferenceTvTransitionControlRequest = {
  action: 'prepare-switch' | 'commit-switch' | 'cancel-switch';
  roomId: string;
  reporterId: string;
  broadcastSessionId?: string;
  participantId?: string;
  transitionId?: string;
};

export async function requestConferenceTvTransition(
  request: ConferenceTvTransitionControlRequest,
  options: {
    baseUrl: string;
    secret: string;
    fetcher?: typeof fetch;
  }
): Promise<ConferenceTvTransitionResult> {
  if (!isConferenceTvTransitionRequest(request)) {
    throw new ConferenceTvTransitionClientError(
      400,
      'Invalid conference TV transition context'
    );
  }

  if (!options.secret || options.secret.length < 32) {
    throw new ConferenceTvTransitionClientError(
      503,
      'Conference TV transition authentication is unavailable'
    );
  }

  let url: URL;
  try {
    url = new URL('/internal/conference-tv/control', options.baseUrl);
  } catch {
    throw new ConferenceTvTransitionClientError(
      503,
      'Conference TV transition destination is invalid'
    );
  }

  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'bridecity-tv-conference-dev-585o' ||
    url.port !== '3205' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new ConferenceTvTransitionClientError(
      503,
      'Unexpected development TV transition destination'
    );
  }

  const expectedStatus: Record<
    ConferenceTvTransitionResult['action'],
    ConferenceTvTransitionStatus
  > = {
    'prepare-switch': 'pending',
    'commit-switch': 'committed',
    'cancel-switch': 'cancelled'
  };
  const expectedExecuted = request.action === 'commit-switch';
  const fetcher = options.fetcher ?? fetch;
  let response: Response;

  try {
    response = await fetcher(url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        'x-conference-tv-secret': options.secret
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    throw new ConferenceTvTransitionClientError(
      503,
      'TV transition outcome is unknown; reconcile with the authorized TV operator before retrying',
      true
    );
  }

  if (!response.ok) {
    if (response.status === 409) {
      throw new ConferenceTvTransitionClientError(
        409,
        'The replacement is not ready or the transition is no longer active'
      );
    }

    throw new ConferenceTvTransitionClientError(
      503,
      response.status >= 500
        ? 'TV transition outcome is unknown; reconcile with the authorized TV operator before retrying'
        : 'Conference TV transition service rejected the request',
      response.status >= 500
    );
  }

  let result: unknown;
  try {
    result = await response.json();
  } catch {
    throw new ConferenceTvTransitionClientError(
      502,
      'TV transition outcome is unknown; reconcile with the authorized TV operator before retrying',
      true
    );
  }

  const resultObject =
    result && typeof result === 'object'
      ? result as Record<string, unknown>
      : null;
  const transitionId = resultObject?.transitionId;

  if (
    !resultObject ||
    resultObject.success !== true ||
    resultObject.switchingExecuted !== expectedExecuted ||
    resultObject.action !== request.action ||
    resultObject.roomId !== request.roomId ||
    resultObject.reporterId !== request.reporterId ||
    typeof transitionId !== 'string' ||
    !UUID_PATTERN.test(transitionId) ||
    (request.action !== 'prepare-switch' &&
      transitionId !== request.transitionId) ||
    resultObject.status !== expectedStatus[request.action]
  ) {
    throw new ConferenceTvTransitionClientError(
      502,
      'TV transition outcome is unknown; reconcile with the authorized TV operator before retrying',
      true
    );
  }

  return {
    success: true,
    switchingExecuted: expectedExecuted,
    action: request.action,
    roomId: request.roomId,
    reporterId: request.reporterId,
    transitionId,
    transitionStatus: expectedStatus[request.action]
  };
}

async function requestConfiguredConferenceTvTransition(
  request: ConferenceTvTransitionControlRequest
): Promise<ConferenceTvTransitionResult> {
  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL;
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE;

  if (!baseUrl || !secretFile) {
    throw new ConferenceTvTransitionClientError(
      503,
      'Development TV integration is not configured'
    );
  }

  let secret: string;
  try {
    secret = (await readFile(secretFile, 'utf8')).trim();
  } catch {
    throw new ConferenceTvTransitionClientError(
      503,
      'Development TV transition authentication is unavailable'
    );
  }

  return requestConferenceTvTransition(request, {
    baseUrl,
    secret
  });
}

export function prepareConferenceTvTransition(
  roomId: string,
  reporterId: string,
  broadcastSessionId: string,
  participantId: string
): Promise<ConferenceTvTransitionResult> {
  return requestConfiguredConferenceTvTransition({
    action: 'prepare-switch',
    roomId,
    reporterId,
    broadcastSessionId,
    participantId
  });
}

export function commitConferenceTvTransition(
  roomId: string,
  reporterId: string,
  broadcastSessionId: string,
  participantId: string,
  transitionId: string
): Promise<ConferenceTvTransitionResult> {
  return requestConfiguredConferenceTvTransition({
    action: 'commit-switch',
    roomId,
    reporterId,
    broadcastSessionId,
    participantId,
    transitionId
  });
}

export function cancelConferenceTvTransition(
  roomId: string,
  reporterId: string,
  transitionId: string
): Promise<ConferenceTvTransitionResult> {
  return requestConfiguredConferenceTvTransition({
    action: 'cancel-switch',
    roomId,
    reporterId,
    transitionId
  });
}
