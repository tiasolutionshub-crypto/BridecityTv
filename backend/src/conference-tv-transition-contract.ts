/**
 * Bride City Connect V2
 * Development-only multi-reporter TV transition contract.
 *
 * This module defines protocol data and validation only.
 * It does not execute television switching.
 */

export type ConferenceTvTransitionAction =
  | 'prepare-switch'
  | 'switch-ready'
  | 'commit-switch'
  | 'cancel-switch';

export type ConferenceTvTransitionStatus =
  | 'pending'
  | 'ready'
  | 'committed'
  | 'cancelled'
  | 'expired';

export interface ConferenceTvTransitionRequest {
  action: ConferenceTvTransitionAction;
  roomId: string;
  reporterId: string;
  broadcastSessionId?: string;
  participantId?: string;
  transitionId?: string;
}

export interface ConferenceTvTransitionResponse {
  success: boolean;
  switchingExecuted: boolean;
  action: ConferenceTvTransitionAction;
  roomId: string;
  reporterId: string;
  transitionId: string;
  status: ConferenceTvTransitionStatus;
  message?: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isConferenceTvTransitionRequest(
  value: unknown
): value is ConferenceTvTransitionRequest {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const request = value as Record<string, unknown>;

  const actions: ConferenceTvTransitionAction[] = [
    'prepare-switch',
    'switch-ready',
    'commit-switch',
    'cancel-switch'
  ];

  if (
    !actions.includes(
      request.action as ConferenceTvTransitionAction
    ) ||
    typeof request.roomId !== 'string' ||
    !UUID_PATTERN.test(request.roomId) ||
    typeof request.reporterId !== 'string' ||
    request.reporterId.length === 0 ||
    request.reporterId.length > 128
  ) {
    return false;
  }

  if (request.action === 'prepare-switch') {
    return (
      typeof request.broadcastSessionId === 'string' &&
      UUID_PATTERN.test(request.broadcastSessionId) &&
      typeof request.participantId === 'string' &&
      UUID_PATTERN.test(request.participantId)
    );
  }

  return (
    typeof request.transitionId === 'string' &&
    UUID_PATTERN.test(request.transitionId)
  );
}
