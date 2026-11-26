export type ParticipantTvAuthorizationContext = {
  roomId: string
  broadcastSessionId: string
  participantId: string
  reporterId: string
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function validateParticipantTvAuthorizationContext(
  input: ParticipantTvAuthorizationContext
): ParticipantTvAuthorizationContext {
  if (
    !UUID_PATTERN.test(input.roomId) ||
    !UUID_PATTERN.test(input.broadcastSessionId) ||
    !UUID_PATTERN.test(input.participantId) ||
    typeof input.reporterId !== 'string' ||
    input.reporterId.length === 0 ||
    input.reporterId.length > 128
  ) {
    throw new Error(
      'Invalid participant television authorization context'
    )
  }

  return {
    roomId: input.roomId,
    broadcastSessionId: input.broadcastSessionId,
    participantId: input.participantId,
    reporterId: input.reporterId
  }
}
