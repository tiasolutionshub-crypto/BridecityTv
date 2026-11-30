import { useCallback, useEffect, useState } from 'react'
import {
  changeParticipantMediaPermission,
  changeMicrophonePermission,
  fetchAdmittedParticipants,
  removeConferenceParticipant,
  type ParticipantMediaPermission,
  type AdmittedParticipant
} from './moderator-participants-api'
import './ModeratorControls.css'
type ModeratorAction = {
  label: string
  description: string
}

const actions: ModeratorAction[] = [
  {
    label: 'Admit Participants',
    description: 'Review and admit waiting participants.'
  },
  {
    label: 'Manage Microphones',
    description: 'Control participant audio permissions.'
  },
  {
    label: 'Manage Cameras',
    description: 'Control participant camera permissions.'
  },
  {
    label: 'Screen Sharing',
    description: 'Control participant screen-sharing permissions.'
  },
  {
    label: 'Remove Participant',
    description: 'Revoke admission and disconnect a participant.'
  }
]

import type { ConferenceParticipant } from './ConferenceParticipant'

type ModeratorControlsProps = {
  roomId: string
  participants: ConferenceParticipant[]
}

export default function ModeratorControls({
  roomId,
  participants
}: ModeratorControlsProps) {
  const [admitted, setAdmitted] = useState<AdmittedParticipant[]>([])
  const [admissionError, setAdmissionError] = useState('')
  const [loadingAdmissions, setLoadingAdmissions] = useState(false)
  const [busyMicrophoneId, setBusyMicrophoneId] = useState('')
  const [busyMediaId, setBusyMediaId] = useState('')
  const [busyRemovalId, setBusyRemovalId] = useState('')

  const refreshAdmissions = useCallback(async () => {
    if (!roomId) {
      setAdmitted([])
      setAdmissionError('')
      return
    }

    setLoadingAdmissions(true)
    setAdmissionError('')

    try {
      const records = await fetchAdmittedParticipants(roomId)
      setAdmitted(records)
    } catch (error) {
      setAdmitted([])
      setAdmissionError(
        error instanceof Error
          ? error.message
          : 'Unable to retrieve admitted participants.'
      )
    } finally {
      setLoadingAdmissions(false)
    }
  }, [roomId])

  async function toggleParticipantMicrophone(
    person: AdmittedParticipant
  ) {
    if (!roomId || busyMicrophoneId) return

    setBusyMicrophoneId(person.admissionId)
    setAdmissionError('')

    try {
      await changeMicrophonePermission(
        roomId,
        person.admissionId,
        !person.microphoneEnabled
      )
      await refreshAdmissions()
    } catch (error) {
      setAdmissionError(
        error instanceof Error
          ? error.message
          : 'Unable to change participant microphone access.'
      )
    } finally {
      setBusyMicrophoneId('')
    }
  }

  async function toggleParticipantMedia(
    person: AdmittedParticipant,
    media: Exclude<ParticipantMediaPermission, 'microphone'>
  ) {
    if (!roomId || busyMediaId || busyMicrophoneId) return

    const enabled = media === 'camera'
      ? !person.cameraEnabled
      : !person.screenSharingEnabled
    const busyId = `${person.admissionId}:${media}`

    setBusyMediaId(busyId)
    setAdmissionError('')

    try {
      await changeParticipantMediaPermission(
        roomId,
        person.admissionId,
        media,
        enabled
      )
      await refreshAdmissions()
    } catch (error) {
      setAdmissionError(
        error instanceof Error
          ? error.message
          : 'Unable to change participant media access.'
      )
    } finally {
      setBusyMediaId('')
    }
  }

  async function removeParticipant(person: AdmittedParticipant) {
    if (!roomId || busyRemovalId) return
    if (!window.confirm(`Remove ${person.displayName} from this conference?`)) {
      return
    }

    setBusyRemovalId(person.admissionId)
    setAdmissionError('')

    try {
      await removeConferenceParticipant(roomId, person.admissionId)
      await refreshAdmissions()
    } catch (error) {
      setAdmissionError(
        error instanceof Error
          ? error.message
          : 'Unable to remove conference participant.'
      )
      await refreshAdmissions()
    } finally {
      setBusyRemovalId('')
    }
  }

  useEffect(() => {
    void refreshAdmissions()
  }, [refreshAdmissions])

  function openWaitingRoom() {
    document.querySelector('[aria-label="Waiting participants"]')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  function openMediaPanel() {
    document.querySelector('.studio-moderator-admissions')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  return (
    <section
      className="studio-moderator-controls"
      aria-label="Moderator controls"
    >
      <h3>Moderator Control Panel</h3>

      <p>
        These controls require an authorized moderator
        and an active conference session.
      </p>

      <div className="studio-moderator-participants">
        <h4>Connected Participants</h4>
        {!roomId ? (
          <p>Select a conference to manage participants.</p>
        ) : participants.length === 0 ? (
          <p>No participants currently connected.</p>
        ) : (
          <ul>
            {participants.map(person => (
              <li key={person.identity}>
                {person.name}
                {person.isLocal ? ' (You)' : ''}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="studio-moderator-admissions">
        <h4>Admitted Participants</h4>
        <button
          type="button"
          disabled={!roomId || loadingAdmissions}
          onClick={() => void refreshAdmissions()}
        >
          {loadingAdmissions ? 'Loading...' : 'Refresh Admissions'}
        </button>
        {admissionError && <p role="alert">{admissionError}</p>}
        {admitted.length === 0 && !loadingAdmissions && !admissionError && (
          <p>No admitted participants available.</p>
        )}
        <ul>
          {admitted.map(person => (
            <li key={person.admissionId}>
              {person.displayName} — {person.role} —{' '}
              {participants.some(
                participant =>
                  participant.identity === person.participantIdentity
              )
                ? 'Connected'
                : 'Not connected'}
              <span>
                Microphone: {person.microphoneEnabled ? 'Allowed' : 'Restricted'}
                {' · '}Camera: {person.cameraEnabled ? 'Allowed' : 'Restricted'}
                {' · '}Screen sharing: {person.screenSharingEnabled ? 'Allowed' : 'Restricted'}
              </span>
              <details className="participant-context-menu">
                <summary
                  aria-label={`Actions for ${person.displayName}`}
                  title={`Actions for ${person.displayName}`}
                >
                  •••
                </summary>
                <div className="participant-context-actions">
                  <button
                    type="button"
                    disabled={Boolean(busyMicrophoneId || busyMediaId || busyRemovalId)}
                    onClick={() => void toggleParticipantMicrophone(person)}
                  >
                    {busyMicrophoneId === person.admissionId
                      ? 'Updating...'
                      : person.microphoneEnabled
                        ? 'Mute'
                        : 'Allow microphone'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyMicrophoneId || busyMediaId || busyRemovalId)}
                    onClick={() => void toggleParticipantMedia(person, 'camera')}
                  >
                    {busyMediaId === `${person.admissionId}:camera`
                      ? 'Updating...'
                      : person.cameraEnabled
                        ? 'Restrict camera'
                        : 'Allow camera'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyMicrophoneId || busyMediaId || busyRemovalId)}
                    onClick={() => void toggleParticipantMedia(person, 'screenShare')}
                  >
                    {busyMediaId === `${person.admissionId}:screenShare`
                      ? 'Updating...'
                      : person.screenSharingEnabled
                        ? 'Restrict screen sharing'
                        : 'Allow screen sharing'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(busyMicrophoneId || busyMediaId || busyRemovalId)}
                    onClick={() => void removeParticipant(person)}
                  >
                    {busyRemovalId === person.admissionId
                      ? 'Removing...'
                      : 'Remove participant'}
                  </button>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </div>

      <div className="studio-moderator-actions">
        {actions.map((action) => (
          <div
            className="studio-moderator-action"
            key={action.label}
          >
            <div>
              <strong>{action.label}</strong>
              <p>{action.description}</p>
            </div>

            {action.label === 'Admit Participants' ? (
              <button type="button" onClick={openWaitingRoom}>
                Open Waiting Room
              </button>
            ) : (
              <button type="button" onClick={openMediaPanel}>
                Open Participant Controls
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
