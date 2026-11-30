import WaitingParticipants from './WaitingParticipants'

import LiveConferenceRoom from './LiveConferenceRoom'
import ProgrammeDirectorWorkspace from './ProgrammeDirectorWorkspace'
import type { ConferenceParticipant } from './ConferenceParticipant'
import { useEffect, useState } from 'react'
import './ConferenceStudio.css'
import './ConferenceProfessional.css'
import './ConferenceReference.css'
import './ConferenceLandscape.css'
import './ConferenceWorkspace.css'
import ModeratorControls from './ModeratorControls'
import ConferencePermissionStatus from './ConferencePermissionStatus'
import MediaLibraryWorkspace from './MediaLibraryWorkspace'
import { apiPath } from '../app-paths'
import ProgrammeBrowser, {
  type Conference,
} from './ProgrammeBrowser'

export default function ConferenceStudio() {
  const [preparedTvSessionId, setPreparedTvSessionId] =
    useState<string | null>(null)
  const [participantPanelOpen, setParticipantPanelOpen] = useState(false)
  const [chatPanelOpen, setChatPanelOpen] = useState(false)
  const [detailsPanelOpen, setDetailsPanelOpen] = useState(false)
  const [mediaConnectionStatus, setMediaConnectionStatus] =
    useState('Not connected')

  const [liveParticipants, setLiveParticipants] =
    useState<ConferenceParticipant[]>([])

  const [opening, setOpening] = useState(false)
  const [openMessage, setOpenMessage] = useState('')

  useEffect(() => {
    function togglePanel(event: Event) {
      const panel = (
        event as CustomEvent<'participants' | 'chat' | 'details'>
      ).detail
      if (panel === 'participants') {
        setParticipantPanelOpen(previous => !previous)
        setChatPanelOpen(false)
        setDetailsPanelOpen(false)
      } else if (panel === 'details') {
        setDetailsPanelOpen(previous => !previous)
        setParticipantPanelOpen(false)
        setChatPanelOpen(false)
      } else {
        setChatPanelOpen(previous => !previous)
        setParticipantPanelOpen(false)
        setDetailsPanelOpen(false)
      }
    }

    window.addEventListener('bcc-toggle-panel', togglePanel)
    return () => window.removeEventListener('bcc-toggle-panel', togglePanel)
  }, [])

  async function openSelectedConference() {
    if (!selectedConference || opening) return

    setOpening(true)
    setOpenMessage('Opening conference...')

    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'same-origin',
        cache: 'no-store'
      })

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain security token.')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Security token missing.')
      }

      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(selectedConference.id)}/open`
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({})
        }
      )

      const body = await response.json() as {
        message?: string
      }

      if (!response.ok) {
        throw new Error(
          body.message ?? `Conference opening failed: HTTP ${response.status}`
        )
      }

      setSelectedConference(previous =>
        previous ? { ...previous, status: 'open' } : previous
      )

      setOpenMessage('Conference opened successfully.')
    } catch (cause) {
      setOpenMessage(
        cause instanceof Error ? cause.message : 'Unable to open conference.'
      )
    } finally {
      setOpening(false)
    }
  }
  const [selectedConference, setSelectedConference] =
    useState<Conference | null>(null)

  return (
    <section className="conference-studio conference-landscape">
      <nav className="conference-navigation-rail"
           aria-label="Conference workspace navigation">
        <div className="conference-rail-brand" title="Bride City Connect">
          BC
        </div>

        <button
          type="button"
          title="Conference home"
          aria-label="Conference home"
          onClick={() => {
            const details = document.getElementById(
              'conference-programme-details'
            ) as HTMLDetailsElement | null

            if (details) {
              details.open = true
              details.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
            }
          }}
        >
          <span aria-hidden="true">⌂</span>
        </button>

        <button
          type="button"
          title="Video conference"
          aria-label="Video conference"
          onClick={() =>
            document.querySelector('.bcc-live-room')
              ?.scrollIntoView({ behavior: 'smooth' })
          }
        >
          <span aria-hidden="true">▣</span>
        </button>

        <button
          type="button"
          title="Discussion"
          aria-label="Discussion"
          onClick={() =>
            document.getElementById('conference-discussion')
              ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          }
        >
          <span aria-hidden="true">☏</span>
        </button>

        <button
          type="button"
          title="Participants"
          aria-label="Participants"
          onClick={() =>
            document.getElementById('conference-participants')
              ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
          }
        >
          <span aria-hidden="true">♙</span>
        </button>

        <button
          type="button"
          title="Programme details"
          aria-label="Programme details"
          onClick={() => {
            const details = document.getElementById(
              'conference-programme-details'
            ) as HTMLDetailsElement | null

            if (details) {
              details.open = true
              details.scrollIntoView({
                behavior: 'smooth',
                block: 'nearest'
              })
            }
          }}
        >
          <span aria-hidden="true">⚙</span>
        </button>
      </nav>

      <div className="conference-landscape-workspace">
      <header className="studio-heading conference-studio-header">
        <div className="conference-studio-header-copy">
          <span className="conference-brand-mark" aria-hidden="true">BC</span>
          <div>
            <span className="studio-eyebrow">BRIDE CITY CONNECT V2</span>
            <h1>{selectedConference?.title || 'Conference Studio'}</h1>
          </div>
        </div>
        <div className="conference-studio-header-actions">
          <span
            className={`studio-status ${
              mediaConnectionStatus === 'Connected' ? 'is-connected' : ''
            }`}
            role="status"
          >
            <span className="conference-status-indicator" aria-hidden="true" />
            {mediaConnectionStatus}
          </span>
        </div>
      </header>

      <div className="studio-layout">
        <div className="studio-main">
          <ProgrammeDirectorWorkspace
            key={`director-${selectedConference?.id ?? 'no-conference'}`}
            roomId={selectedConference?.id ?? ''}
            onSessionPrepared={setPreparedTvSessionId}
          />
          <MediaLibraryWorkspace />

          {/* LiveKit owns the active conference stage and media controls. */}
          <LiveConferenceRoom
              key={`live-${selectedConference?.id ?? 'no-conference'}`}
              roomId={selectedConference?.id ?? ''}
            onParticipantsChange={setLiveParticipants}
            onConnectionStatusChange={setMediaConnectionStatus}
            detailsPanelOpen={detailsPanelOpen}
            broadcastSessionId={preparedTvSessionId}
            enableBroadcastPreparation
            />

          <ProgrammeBrowser
            selectedRoomId={selectedConference?.id ?? ''}
            onConferenceStatusUpdate={conference => {
              setSelectedConference(previous =>
                previous?.id === conference.id &&
                (previous.status !== conference.status ||
                 previous.sessionStatus !== conference.sessionStatus)
                  ? conference
                  : previous
              )
            }}
            onSelectConference={conference => {
              if (selectedConference?.id !== conference.id) {
                setPreparedTvSessionId(null)
                setMediaConnectionStatus('Not connected')
              }
              setSelectedConference(conference)
              setOpenMessage('')
            }}
          />

          <section className="studio-information">
            <h3>Conference Session Control</h3>
            <p>
              {selectedConference
                ? `Selected programme: ${selectedConference.title}`
                : 'Select a programme to manage its conference session.'}
            </p>
            <p>
              Status: {selectedConference?.status ?? 'No conference selected'}
            </p>
            <button
              type="button"
              disabled={
                !selectedConference ||
                opening ||
                selectedConference.status === 'open' ||
                selectedConference.status === 'ended'
              }
              onClick={() => void openSelectedConference()}
            >
              {opening ? 'Opening Conference...' : 'Open Conference'}
            </button>
            {openMessage && <p role="status">{openMessage}</p>}
            <p>
              Only the authorized moderator may open a conference
              during its scheduled session.
            </p>
          </section>


          <div className="studio-information">
            <h3>Conference Information</h3>
            <p>
              {selectedConference
                ? `Selected: ${selectedConference.title}. Room status: ${selectedConference.status}.`
                : 'Select a conference from Available Conferences to prepare for joining.'}
            </p>
          </div>
        </div>

        <aside
          className={`studio-sidebar studio-split-sidebar ${
            participantPanelOpen || chatPanelOpen || detailsPanelOpen
              ? 'is-open' : ''
          } ${participantPanelOpen ? 'is-participants-open' : ''} ${
            chatPanelOpen ? 'is-chat-open' : ''
          } ${detailsPanelOpen ? 'is-details-open' : ''
          }`}
          aria-label="Conference side panels"
        >
          <section className="studio-participants-panel"
                   id="conference-participants"
                   aria-label="Conference participants">
            <div className="studio-split-heading">
              <h3>Participants</h3>
              <span aria-live="polite">
                {liveParticipants.length} connected
              </span>
              <button
                type="button"
                className="conference-panel-close"
                aria-label="Close participants panel"
                onClick={() => setParticipantPanelOpen(false)}
              >
                ×
              </button>
            </div>
            {participantPanelOpen && (
              <div className="conference-moderator-panel">
                <ConferencePermissionStatus />
                <ModeratorControls
                  roomId={selectedConference?.id ?? ''}
                  participants={liveParticipants}
                />
                <WaitingParticipants
                  key={selectedConference?.id ?? 'no-conference'}
                  roomId={selectedConference?.id ?? ''}
                />
              </div>
            )}
            <div className="studio-split-body">
              {liveParticipants.length === 0 ? (
                <div className="studio-empty">
                  No participants connected.
                </div>
              ) : (
                <ul className="studio-live-participants">
                  {liveParticipants.map(person => (
                    <li key={person.identity}>
                      <span className="studio-participant-avatar">
                        {person.name.charAt(0).toUpperCase()}
                      </span>
                      <span className="studio-participant-name">
                        {person.name}
                        {person.isLocal ? ' (You)' : ''}
                      </span>
                      <span title={person.microphoneEnabled
                        ? 'Microphone on' : 'Microphone muted'}>
                        {person.microphoneEnabled ? '🎤' : '🔇'}
                      </span>
                      <span title={person.cameraEnabled
                        ? 'Camera on' : 'Camera off'}>
                        {person.cameraEnabled ? '📹' : '🚫'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          <section className="studio-discussion-panel"
                   id="conference-discussion"
                   aria-label="Conference discussion">
            <div className="studio-split-heading">
              <h3>Discussion</h3>
              <span>Chat</span>
              <button
                type="button"
                className="conference-panel-close"
                aria-label="Close discussion panel"
                onClick={() => setChatPanelOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="studio-split-body">
              <div className="studio-empty">
                Live conference messaging is not connected yet.
              </div>
            </div>
            <div className="studio-chat-composer">
              <input
                type="text"
                placeholder="Messaging unavailable"
                aria-label="Conference message"
                disabled
              />
              <button type="button" disabled>
                Send
              </button>
            </div>
          </section>

          <details className="studio-details-drawer"
                   id="conference-programme-details"
                   open={detailsPanelOpen}
                   onToggle={event =>
                     setDetailsPanelOpen(event.currentTarget.open)
                   }>
            <summary>Programme details</summary>
            <p>
              {selectedConference
                ? `Programme: ${selectedConference.title}`
                : 'No programme selected.'}
            </p>
            <p>
              Status: {selectedConference?.status ?? 'Not selected'}
            </p>
          </details>
        </aside>
      </div>
      </div>
    </section>
  )
}
