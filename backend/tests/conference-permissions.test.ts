import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canPublishMedia,
  canStartIndividualCall,
  canViewParticipantPresence,
  hasConferencePermission,
  isVisibleObserverRole,
  type ConferencePermissionContext
} from '../src/conference-permissions';

function context(
  overrides: Partial<ConferencePermissionContext> = {}
): ConferencePermissionContext {
  return {
    roomId: 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab',
    admissionRole: 'participant',
    participantKind: 'member',
    admissionStatus: 'admitted',
    roomModeratorAuthorized: false,
    ...overrides
  };
}

test('conference permissions default deny without explicit grants', () => {
  const member = context({
    admissionRole: 'participant',
    participantKind: 'member'
  });

  assert.equal(
    hasConferencePermission(member, 'can_send_group_messages'),
    false
  );
  assert.equal(hasConferencePermission(member, 'can_call'), false);
  assert.equal(hasConferencePermission(member, 'can_vote'), false);
  assert.equal(
    hasConferencePermission(member, 'can_manage_permissions'),
    false
  );
});

test('waiting, denied, and removed admissions cannot use granted permissions', () => {
  for (const admissionStatus of ['waiting', 'denied', 'removed'] as const) {
    assert.equal(
      hasConferencePermission(
        context({
          admissionStatus,
          grants: { can_send_group_messages: true }
        }),
        'can_send_group_messages'
      ),
      false
    );
  }
});

test('existing admission roles remain compatible and platform roles do not grant conference permissions', () => {
  const existingRoles = [
    'moderator',
    'speaker',
    'participant',
    'observer'
  ] as const;

  for (const admissionRole of existingRoles) {
    assert.equal(
      hasConferencePermission(
        context({
          admissionRole,
          grants: { can_send_group_messages: true }
        }),
        'can_send_group_messages'
      ),
      true
    );
  }

  const platformAdminOnly = {
    ...context(),
    platformRole: 'super_admin'
  };
  assert.equal(
    hasConferencePermission(platformAdminOnly,
      'can_manage_permissions'
    ),
    false
  );
});

test('moderator-only operations require room authorization as well as a grant', () => {
  assert.equal(
    hasConferencePermission(
      context({ grants: { can_manage_permissions: true } }),
      'can_manage_permissions'
    ),
    false
  );

  assert.equal(
    hasConferencePermission(
      context({
        roomModeratorAuthorized: true,
        grants: { can_manage_permissions: true }
      }),
      'can_manage_permissions'
    ),
    true
  );

  assert.equal(
    hasConferencePermission(
      context({
        admissionRole: 'moderator',
        admissionStatus: 'not_applicable',
        roomModeratorAuthorized: true,
        grants: { can_manage_permissions: true }
      }),
      'can_manage_permissions'
    ),
    true
  );

  assert.equal(
    hasConferencePermission(
      context({
        admissionRole: 'moderator',
        admissionStatus: 'not_applicable',
        grants: { can_manage_permissions: true }
      }),
      'can_manage_permissions'
    ),
    false
  );
});

test('observers can never publish media, even if an override is supplied', () => {
  const observer = context({
    admissionRole: 'observer',
    grants: {
      can_publish_audio: true,
      can_publish_video: true,
      can_share_screen: true
    }
  });

  assert.equal(canPublishMedia(observer, 'can_publish_audio'), false);
  assert.equal(canPublishMedia(observer, 'can_publish_video'), false);
  assert.equal(canPublishMedia(observer, 'can_share_screen'), false);
  assert.equal(isVisibleObserverRole(observer), true);
});

test('voting and judging require their separate capabilities and explicit grants', () => {
  assert.equal(
    hasConferencePermission(
      context({ grants: { can_vote: true } }),
      'can_vote'
    ),
    false
  );
  assert.equal(
    hasConferencePermission(
      context({
        capabilities: ['voter'],
        grants: { can_vote: true }
      }),
      'can_vote'
    ),
    true
  );
  assert.equal(
    hasConferencePermission(
      context({
        capabilities: ['voter'],
        grants: { can_judge: true }
      }),
      'can_judge'
    ),
    false
  );
  assert.equal(
    hasConferencePermission(
      context({
        capabilities: ['judge'],
        grants: { can_judge: true }
      }),
      'can_judge'
    ),
    true
  );
});

test('invisible observers are hidden from ordinary presence', () => {
  const invisibleObserver = context({
    admissionRole: 'observer',
    observerVisibility: 'invisible',
    grants: {
      can_view_presence: true
    }
  });
  const ordinaryMember = context({
    grants: { can_view_presence: true }
  });
  const moderator = context({
    admissionRole: 'moderator',
    admissionStatus: 'not_applicable',
    roomModeratorAuthorized: true,
    grants: { can_view_presence: true }
  });

  assert.equal(
    canViewParticipantPresence(ordinaryMember, invisibleObserver),
    false
  );
  assert.equal(
    canViewParticipantPresence(moderator, invisibleObserver),
    true
  );
});

test('individual calls require same-room visibility and both endpoint grants', () => {
  const sender = context({
    grants: {
      can_view_presence: true,
      can_call: true
    }
  });
  const recipient = context({
    grants: { can_call: true }
  });

  assert.equal(canStartIndividualCall(sender, recipient), true);
  assert.equal(
    canStartIndividualCall(
      sender,
      context({
        ...recipient,
        grants: { can_call: false }
      })
    ),
    false
  );
});

test('visitors do not inherit permissions from their participant kind', () => {
  assert.equal(
    hasConferencePermission(
      context({ participantKind: 'visitor' }),
      'can_send_group_messages'
    ),
    false
  );
});
