export type ConferenceCallStatus =
  | 'ringing'
  | 'accepted'
  | 'rejected'
  | 'ended'
  | 'expired'
  | 'cancelled';

export type ConferenceCallTransition =
  | 'accept'
  | 'reject'
  | 'cancel'
  | 'end';

export type ConferenceCallSession = {
  id: string;
  callerId: string;
  calleeId: string;
  status: ConferenceCallStatus;
  expiresAt: number;
};

export class ConferenceCallSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConferenceCallSessionError';
  }
}

export function transitionConferenceCall(
  call: ConferenceCallSession,
  action: ConferenceCallTransition,
  actorId: string,
  now: number = Date.now()
): ConferenceCallSession {
  if (call.status !== 'ringing' && call.status !== 'accepted') {
    throw new ConferenceCallSessionError('Call is already terminal');
  }
  if (call.expiresAt <= now) {
    throw new ConferenceCallSessionError('Call has expired');
  }

  if (action === 'accept') {
    if (actorId !== call.calleeId || call.status !== 'ringing') {
      throw new ConferenceCallSessionError('Only the callee can accept a ringing call');
    }
    return { ...call, status: 'accepted' };
  }
  if (action === 'reject') {
    if (actorId !== call.calleeId || call.status !== 'ringing') {
      throw new ConferenceCallSessionError('Only the callee can reject a ringing call');
    }
    return { ...call, status: 'rejected' };
  }
  if (action === 'cancel') {
    if (actorId !== call.callerId || call.status !== 'ringing') {
      throw new ConferenceCallSessionError('Only the caller can cancel a ringing call');
    }
    return { ...call, status: 'cancelled' };
  }
  if (action === 'end') {
    if (
      call.status !== 'accepted' ||
      (actorId !== call.callerId && actorId !== call.calleeId)
    ) {
      throw new ConferenceCallSessionError('Only accepted call participants can end the call');
    }
    return { ...call, status: 'ended' };
  }
  throw new ConferenceCallSessionError('Unsupported call action');
}
