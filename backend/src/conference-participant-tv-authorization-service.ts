import {
  type ParticipantTvAuthorizationContext,
  validateParticipantTvAuthorizationContext
} from './conference-participant-tv-authorization-contract'

import {
  verifyParticipantTvSelection
} from './conference-participant-tv-selection-service'

import {
  verifyConferenceTvReporterOwnership
} from './conference-tv-reporter-ownership-client'

export type VerifiedParticipantTvAuthorization = {
  roomId: string
  broadcastSessionId: string
  participantId: string
  reporterId: string
  verified: true
}

export async function verifyParticipantTvAuthorization(
  directorId: string,
  input: ParticipantTvAuthorizationContext
): Promise<VerifiedParticipantTvAuthorization> {
  const context =
    validateParticipantTvAuthorizationContext(input)

  if (
    typeof directorId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(directorId)
  ) {
    throw new Error('Invalid television Director identity')
  }

  await verifyParticipantTvSelection(
    directorId,
    context.roomId,
    context.broadcastSessionId,
    context.participantId
  )

  const reporterVerified =
    await verifyConferenceTvReporterOwnership(
      context.roomId,
      context.reporterId
    )

  if (!reporterVerified) {
    throw new Error(
      'Conference television reporter ownership not verified'
    )
  }

  // Recheck participant authorization after the network request.
  // This reduces the window for consent or session changes.
  await verifyParticipantTvSelection(
    directorId,
    context.roomId,
    context.broadcastSessionId,
    context.participantId
  )

  return {
    ...context,
    verified: true
  }
}
