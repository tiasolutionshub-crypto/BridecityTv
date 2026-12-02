import { apiPath } from '../../app-paths'

export type AdmittedParticipant = {
  admissionId: string
  participantIdentity: string
  displayName: string
  role: string
  microphoneEnabled: boolean
  cameraEnabled: boolean
  screenSharingEnabled: boolean
}

export type ParticipantMediaPermission =
  | 'microphone'
  | 'camera'
  | 'screenShare'

type AdmittedParticipantsResponse = {
  status: string
  participants?: AdmittedParticipant[]
  message?: string
}

export async function fetchAdmittedParticipants(
  roomId: string
): Promise<AdmittedParticipant[]> {
  const response = await fetch(
    apiPath(
      `conferences/${encodeURIComponent(roomId)}/admitted-participants`
    ),
    {
      credentials: 'same-origin',
      cache: 'no-store'
    }
  )

  const result =
    (await response.json()) as AdmittedParticipantsResponse

  if (!response.ok || result.status !== 'success') {
    throw new Error(
      result.message ?? 'Unable to retrieve admitted participants.'
    )
  }

  return result.participants ?? []
}


export async function changeMicrophonePermission(
  roomId: string,
  admissionId: string,
  enabled: boolean
): Promise<boolean> {
  return changeParticipantMediaPermission(
    roomId,
    admissionId,
    'microphone',
    enabled
  )
}

export async function changeParticipantMediaPermission(
  roomId: string,
  admissionId: string,
  media: ParticipantMediaPermission,
  enabled: boolean
): Promise<boolean> {
  const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
    credentials: 'same-origin',
    cache: 'no-store'
  })

  if (!csrfResponse.ok) {
    throw new Error('Unable to initialize secure media control.')
  }

  const csrfData: { csrfToken?: string } = await csrfResponse.json()

  if (!csrfData.csrfToken) {
    throw new Error('Security token was not returned.')
  }

  const response = await fetch(
    apiPath(
      `conferences/${encodeURIComponent(roomId)}/admissions/${encodeURIComponent(admissionId)}/media-permission`
    ),
    {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        'csrf-token': csrfData.csrfToken
      },
      body: JSON.stringify({ media, enabled })
    }
  )

  const result: {
    status?: string
    message?: string
    media?: ParticipantMediaPermission
    enabled?: boolean
    microphoneEnabled?: boolean
  } = await response.json()

  if (
    !response.ok ||
    result.status !== 'success' ||
    result.media !== media ||
    result.enabled !== enabled
  ) {
    throw new Error(
      result.message ?? 'Unable to change participant media permission.'
    )
  }

  return result.enabled
}

export async function removeConferenceParticipant(
  roomId: string,
  admissionId: string
): Promise<void> {
  const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
    credentials: 'same-origin',
    cache: 'no-store'
  })

  if (!csrfResponse.ok) {
    throw new Error('Unable to initialize secure participant removal.')
  }

  const csrfData: { csrfToken?: string } = await csrfResponse.json()

  if (!csrfData.csrfToken) {
    throw new Error('Security token was not returned.')
  }

  const response = await fetch(
    apiPath(
      `conferences/${encodeURIComponent(roomId)}/admissions/${encodeURIComponent(admissionId)}/removal`
    ),
    {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: {
        'csrf-token': csrfData.csrfToken
      }
    }
  )

  const result: {
    status?: string
    message?: string
  } = await response.json()

  if (!response.ok || result.status !== 'success') {
    throw new Error(
      result.message ?? 'Unable to remove conference participant.'
    )
  }
}
