/**
 * Bride City Connect V2
 * Conference television control contract.
 *
 * Development only.
 * Does not connect to or modify the TV server.
 */

export type ConferenceTvAction =
  | 'take-live'
  | 'stop-live'
  | 'prepare-switch'
  | 'commit-switch'
  | 'cancel-switch';

export interface ConferenceTvControlRequest {
  action: ConferenceTvAction;
  roomId: string;
  moderatorId: string;
  reporterId: string;
}

export interface ConferenceTvControlResponse {
  success: boolean;
  action: ConferenceTvAction;
  roomId: string;
  message: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isConferenceTvControlRequest(
  value: unknown
): value is ConferenceTvControlRequest {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const request = value as Record<string, unknown>;

  return (
    (request.action === 'take-live' ||
      request.action === 'stop-live' ||
      request.action === 'prepare-switch' ||
      request.action === 'commit-switch' ||
      request.action === 'cancel-switch') &&
    typeof request.roomId === 'string' &&
    UUID_PATTERN.test(request.roomId) &&
    typeof request.moderatorId === 'string' &&
    UUID_PATTERN.test(request.moderatorId) &&
    typeof request.reporterId === 'string' &&
    request.reporterId.length > 0 &&
    request.reporterId.length <= 128
  );
}
