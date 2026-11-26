export const CONFERENCE_PERMISSIONS = [
  'can_view_presence',
  'can_publish_audio',
  'can_publish_video',
  'can_share_screen',
  'can_subscribe_media',
  'can_read_group_messages',
  'can_send_group_messages',
  'can_call',
  'can_vote',
  'can_judge',
  'can_manage_interactions',
  'can_manage_permissions',
  'can_remove_participants'
] as const;

export type ConferencePermission =
  (typeof CONFERENCE_PERMISSIONS)[number];

export type ExistingConferenceAdmissionRole =
  | 'moderator'
  | 'speaker'
  | 'participant'
  | 'observer';

export type ConferenceParticipantKind = 'member' | 'visitor';
export type ConferenceCapability = 'voter' | 'judge';
export type ObserverVisibility = 'visible' | 'invisible';
export type ConferenceAdmissionStatus =
  | 'not_applicable'
  | 'waiting'
  | 'admitted'
  | 'denied'
  | 'removed';

export interface ConferencePermissionContext {
  roomId: string;
  admissionRole: ExistingConferenceAdmissionRole;
  participantKind: ConferenceParticipantKind;
  admissionStatus: ConferenceAdmissionStatus;
  observerVisibility?: ObserverVisibility;
  capabilities?: readonly ConferenceCapability[];
  grants?: Partial<Record<ConferencePermission, boolean>>;
  roomModeratorAuthorized: boolean;
}

const MODERATOR_ONLY_PERMISSIONS = new Set<ConferencePermission>([
  'can_manage_interactions',
  'can_manage_permissions',
  'can_remove_participants'
]);

const OBSERVER_PUBLISH_PERMISSIONS = new Set<ConferencePermission>([
  'can_publish_audio',
  'can_publish_video',
  'can_share_screen'
]);

function isAdmitted(context: ConferencePermissionContext): boolean {
  return (
    context.admissionStatus === 'admitted' ||
    (
      context.admissionStatus === 'not_applicable' &&
      context.admissionRole === 'moderator' &&
      context.roomModeratorAuthorized
    )
  );
}

function isVisibleObserver(
  context: ConferencePermissionContext
): boolean {
  return (
    context.admissionRole === 'observer' &&
    (context.observerVisibility ?? 'visible') === 'visible'
  );
}

export function hasConferencePermission(
  context: ConferencePermissionContext,
  permission: ConferencePermission
): boolean {
  if (!isAdmitted(context)) return false;

  if (
    MODERATOR_ONLY_PERMISSIONS.has(permission) &&
    !context.roomModeratorAuthorized
  ) {
    return false;
  }

  if (
    context.admissionRole === 'observer' &&
    OBSERVER_PUBLISH_PERMISSIONS.has(permission)
  ) {
    return false;
  }

  if (
    permission === 'can_vote' &&
    !context.capabilities?.includes('voter')
  ) {
    return false;
  }

  if (
    permission === 'can_judge' &&
    !context.capabilities?.includes('judge')
  ) {
    return false;
  }

  return context.grants?.[permission] === true;
}

export function canViewParticipantPresence(
  viewer: ConferencePermissionContext,
  subject: ConferencePermissionContext
): boolean {
  if (
    viewer.roomId !== subject.roomId ||
    !isAdmitted(viewer) ||
    !isAdmitted(subject)
  ) {
    return false;
  }

  if (subject.observerVisibility === 'invisible') {
    return (
      viewer.roomModeratorAuthorized &&
      hasConferencePermission(viewer, 'can_view_presence')
    );
  }

  return hasConferencePermission(viewer, 'can_view_presence');
}

export function canStartIndividualCall(
  caller: ConferencePermissionContext,
  callee: ConferencePermissionContext
): boolean {
  if (
    !canViewParticipantPresence(caller, callee) ||
    !hasConferencePermission(caller, 'can_call') ||
    !hasConferencePermission(callee, 'can_call')
  ) {
    return false;
  }

  return (
    callee.observerVisibility !== 'invisible' ||
    caller.roomModeratorAuthorized
  );
}

export function canPublishMedia(
  context: ConferencePermissionContext,
  permission:
    | 'can_publish_audio'
    | 'can_publish_video'
    | 'can_share_screen'
): boolean {
  if (context.admissionRole === 'observer') return false;
  return hasConferencePermission(context, permission);
}

export function isVisibleObserverRole(
  context: ConferencePermissionContext
): boolean {
  return isVisibleObserver(context);
}
