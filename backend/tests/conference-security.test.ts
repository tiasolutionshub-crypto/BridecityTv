import assert from 'node:assert/strict';
import test from 'node:test';
import { TrackSource } from 'livekit-server-sdk';

import {
  signGuestIdentityCookie,
  verifyGuestIdentityCookie
} from '../src/conference-guest-admission-service';
import { isConferenceJoinable } from '../src/conference-join-service';
import {
  buildMicrophonePermission,
  buildParticipantMediaPermission,
  applyParticipantMediaPermissionChange,
  type MicrophonePermissionTarget
} from '../src/conference-microphone-service';

const guestIdentityId = 'c0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab';
const cookieSecret = 'test-secret-with-at-least-32-bytes-long';
const roomState = {
  programmeStatus: 'published',
  roomStatus: 'open',
  sessionStatus: 'live',
  startsAt: new Date('2026-01-01T10:00:00.000Z'),
  endsAt: new Date('2026-01-01T11:00:00.000Z')
};

test('guest identity cookie rejects unsigned or substituted identifiers', () => {
  const signed = signGuestIdentityCookie(
    guestIdentityId,
    cookieSecret
  );

  assert.equal(
    verifyGuestIdentityCookie(signed, cookieSecret),
    guestIdentityId
  );
  assert.equal(
    verifyGuestIdentityCookie(guestIdentityId, cookieSecret),
    undefined
  );
  assert.equal(
    verifyGuestIdentityCookie(
      signed.replace(guestIdentityId, 'd0e0a68d-14a2-4c36-a7ce-a3d57a4c95ab'),
      cookieSecret
    ),
    undefined
  );
  assert.equal(
    verifyGuestIdentityCookie(signed, 'another-test-secret-that-is-long-enough'),
    undefined
  );
});

test('conference join requires a published, open, live session within its time window', () => {
  const now = new Date('2026-01-01T10:30:00.000Z').getTime();

  assert.equal(isConferenceJoinable(roomState, now), true);
  for (const programmeStatus of [
    'suspended',
    'cancelled',
    'completed'
  ]) {
    assert.equal(
      isConferenceJoinable({ ...roomState, programmeStatus }, now),
      false
    );
  }
  assert.equal(
    isConferenceJoinable({
      ...roomState,
      sessionStatus: 'ended'
    }, now),
    false
  );
  assert.equal(
    isConferenceJoinable(roomState, new Date('2026-01-01T11:00:00Z').getTime()),
    false
  );
});

test('microphone permission changes preserve independent media rights', () => {
  const target: MicrophonePermissionTarget = {
    admissionId: '4bf5e782-706c-4a64-a746-5acd60921793',
    roomId: 'edbb60d3-68ac-424c-8a99-24bb9d40f14d',
    mediaRoomName: 'conference-room',
    participantIdentity: 'guest-4bf5e782-706c-4a64-a746-5acd60921793',
    canPublishAudio: true,
    canPublishVideo: true,
    canShareScreen: true,
    canSendData: false
  };

  const permission = buildMicrophonePermission(target, false);

  assert.equal(permission.canPublish, true);
  assert.deepEqual(permission.canPublishSources, [
    TrackSource.CAMERA,
    TrackSource.SCREEN_SHARE,
    TrackSource.SCREEN_SHARE_AUDIO
  ]);
  assert.equal(permission.canPublishData, false);
});

test('camera and screen-share permissions only change their own LiveKit sources', () => {
  const target: MicrophonePermissionTarget = {
    admissionId: '4bf5e782-706c-4a64-a746-5acd60921793',
    roomId: 'edbb60d3-68ac-424c-8a99-24bb9d40f14d',
    mediaRoomName: 'conference-room',
    participantIdentity: 'guest-4bf5e782-706c-4a64-a746-5acd60921793',
    canPublishAudio: true,
    canPublishVideo: true,
    canShareScreen: true,
    canSendData: true
  };

  const cameraDisabled = buildParticipantMediaPermission(
    target,
    'camera',
    false
  );
  assert.deepEqual(cameraDisabled.canPublishSources, [
    TrackSource.MICROPHONE,
    TrackSource.SCREEN_SHARE,
    TrackSource.SCREEN_SHARE_AUDIO
  ]);
  assert.equal(cameraDisabled.canPublishData, true);

  const screenSharingDisabled = buildParticipantMediaPermission(
    target,
    'screenShare',
    false
  );
  assert.deepEqual(screenSharingDisabled.canPublishSources, [
    TrackSource.CAMERA,
    TrackSource.MICROPHONE
  ]);
});

test('revoking connected media permission persists, disconnects, and revokes tokens', async () => {
  const target: MicrophonePermissionTarget = {
    admissionId: '4bf5e782-706c-4a64-a746-5acd60921793',
    roomId: 'edbb60d3-68ac-424c-8a99-24bb9d40f14d',
    mediaRoomName: 'conference-room',
    participantIdentity: 'guest-4bf5e782-706c-4a64-a746-5acd60921793',
    canPublishAudio: true,
    canPublishVideo: true,
    canShareScreen: true,
    canSendData: false
  };
  const calls: string[] = [];

  await applyParticipantMediaPermissionChange(
    target,
    'microphone',
    false,
    true,
    {
      synchronize: async (_target, _media, enabled) => {
        calls.push(`synchronize:${enabled}`);
        return true;
      },
      persist: async () => {
        calls.push('persist');
      },
      revokeToken: async () => {
        calls.push('revoke-token');
      }
    }
  );

  assert.deepEqual(calls, [
    'synchronize:false',
    'persist',
    'revoke-token'
  ]);
});

test('repeating a revoked permission retries LiveKit synchronization without duplicate persistence', async () => {
  const target: MicrophonePermissionTarget = {
    admissionId: '4bf5e782-706c-4a64-a746-5acd60921793',
    roomId: 'edbb60d3-68ac-424c-8a99-24bb9d40f14d',
    mediaRoomName: 'conference-room',
    participantIdentity: 'guest-4bf5e782-706c-4a64-a746-5acd60921793',
    canPublishAudio: false,
    canPublishVideo: true,
    canShareScreen: true,
    canSendData: false
  };
  const calls: string[] = [];

  await applyParticipantMediaPermissionChange(
    target,
    'microphone',
    false,
    false,
    {
      synchronize: async (_target, _media, enabled) => {
        calls.push(`synchronize:${enabled}`);
        return true;
      },
      persist: async () => {
        calls.push('persist');
      },
      revokeToken: async () => {
        calls.push('revoke-token');
      }
    }
  );

  assert.deepEqual(calls, ['synchronize:false', 'revoke-token']);
});
