import {
  requireConferenceTvEligibility
} from './conference-tv-authorization';

type BroadcastConsent = {
  moderatorId: string;
  roomId: string;
  grantedAt: number;
};

const activeConsents = new Map<string, BroadcastConsent>();

export async function grantConferenceTvConsent(
  moderatorId: string,
  roomId: string
): Promise<void> {
  await requireConferenceTvEligibility(moderatorId, roomId);

  activeConsents.set(roomId, {
    moderatorId,
    roomId,
    grantedAt: Date.now()
  });
}

export function revokeConferenceTvConsent(
  moderatorId: string,
  roomId: string
): boolean {
  const consent = activeConsents.get(roomId);

  if (!consent || consent.moderatorId !== moderatorId) {
    return false;
  }

  return activeConsents.delete(roomId);
}

export async function hasConferenceTvConsent(
  moderatorId: string,
  roomId: string
): Promise<boolean> {
  const consent = activeConsents.get(roomId);

  if (!consent || consent.moderatorId !== moderatorId) {
    return false;
  }

  try {
    await requireConferenceTvEligibility(moderatorId, roomId);
    return true;
  } catch {
    activeConsents.delete(roomId);
    return false;
  }
}
