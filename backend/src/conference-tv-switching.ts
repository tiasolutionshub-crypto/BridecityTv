/**
 * Bride City Connect V2
 * Conference television switching foundation.
 *
 * Development only.
 * No production connection or switching commands.
 */

export interface TvReporter {
  id: string;
  name: string;
  ready: boolean;
}

export interface TvChannelState {
  type: 'state';
  onAir: string | null;
  previewId: string | null;
  reporters: TvReporter[];
  directorOnline: boolean;
}

export interface TvSwitchingResult {
  success: boolean;
  message: string;
}

export function isTvChannelState(
  value: unknown
): value is TvChannelState {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const state = value as Record<string, unknown>;

  return (
    state.type === 'state' &&
    (typeof state.onAir === 'string' ||
      state.onAir === null) &&
    (typeof state.previewId === 'string' ||
      state.previewId === null) &&
    Array.isArray(state.reporters) &&
    typeof state.directorOnline === 'boolean'
  );
}

export function canStopConferenceBroadcast(
  state: TvChannelState,
  conferenceReporterId: string
): boolean {
  return (
    conferenceReporterId.length > 0 &&
    state.onAir === conferenceReporterId
  );
}

export function canTakeConferenceLive(
  state: TvChannelState,
  conferenceReporterId: string
): boolean {
  const reporter = state.reporters.find(
    item => item.id === conferenceReporterId
  );

  return (
    state.onAir === null &&
    reporter?.ready === true
  );
}

export type ConferenceTvSwitchDecision =
  | {
      allowed: true;
      action: 'take-live' | 'stop-live';
      reporterId: string;
    }
  | {
      allowed: false;
      reason: string;
    };

export function evaluateConferenceTvSwitch(
  action: 'take-live' | 'stop-live',
  state: TvChannelState,
  conferenceReporterId: string
): ConferenceTvSwitchDecision {
  if (!conferenceReporterId) {
    return {
      allowed: false,
      reason: 'Conference reporter identity is required'
    };
  }

  if (action === 'take-live') {
    if (!canTakeConferenceLive(state, conferenceReporterId)) {
      return {
        allowed: false,
        reason: 'Channel occupied or conference reporter not ready'
      };
    }

    return {
      allowed: true,
      action,
      reporterId: conferenceReporterId
    };
  }

  if (!canStopConferenceBroadcast(state, conferenceReporterId)) {
    return {
      allowed: false,
      reason: 'Conference does not own the current transmission'
    };
  }

  return {
    allowed: true,
    action,
    reporterId: conferenceReporterId
  };
}
