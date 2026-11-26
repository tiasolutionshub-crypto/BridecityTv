/**
 * Bride City Connect V2
 * Participant-scoped conference television admission.
 *
 * Development-only validation contract.
 *
 * Validation does not establish authorization, consent,
 * reporter ownership or media-source integrity.
 */

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ConferenceTvParticipantAdmissionContext {
  roomId: string;
  broadcastSessionId: string;
  participantId: string;
}

export function validateConferenceTvParticipantAdmission(
  input: unknown
): ConferenceTvParticipantAdmissionContext {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input)
  ) {
    throw new Error(
      'Invalid participant television admission context'
    );
  }

  const value = input as Record<string, unknown>;

  for (const field of [
    'roomId',
    'broadcastSessionId',
    'participantId'
  ]) {
    if (
      typeof value[field] !== 'string' ||
      !UUID_PATTERN.test(value[field])
    ) {
      throw new Error(
        'Invalid participant television admission field: ' +
        field
      );
    }
  }

  return {
    roomId: value.roomId as string,
    broadcastSessionId: value.broadcastSessionId as string,
    participantId: value.participantId as string
  };
}
