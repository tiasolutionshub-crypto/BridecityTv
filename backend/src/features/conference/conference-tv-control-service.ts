/**
 * Bride City Connect V2
 * Conference television control preparation.
 *
 * Development only.
 * Does not issue television switching commands.
 */

import {
  hasPersistentTvConsent
} from './conference-tv-persistent-consent';

import {
  requireConferenceTvEligibility
} from './conference-tv-authorization';

import {
  isConferenceTvControlRequest,
  type ConferenceTvControlRequest,
  type ConferenceTvControlResponse
} from './conference-tv-control-contract';

export async function prepareConferenceTvControl(
  input: unknown,
  authenticatedModeratorId: string
): Promise<ConferenceTvControlResponse> {

  if (!isConferenceTvControlRequest(input)) {
    throw new Error('Invalid conference TV control request');
  }

  const request: ConferenceTvControlRequest = input;

  if (request.moderatorId !== authenticatedModeratorId) {
    throw new Error('Moderator identity mismatch');
  }

  await requireConferenceTvEligibility(
    authenticatedModeratorId,
    request.roomId
  );

  const authorized = await hasPersistentTvConsent(
    authenticatedModeratorId,
    request.roomId
  );

  if (
    !authorized &&
    request.action !== 'stop-live' &&
    request.action !== 'cancel-switch'
  ) {
    throw new Error(
      'Conference television authorization is required'
    );
  }

  return {
    success: true,
    action: request.action,
    roomId: request.roomId,
    message:
      'Conference TV control authorized for this conference'
  };
}
