import { useEffect, useState } from 'react'
import { apiPath } from '../../app-paths'
import LiveConferenceRoom from './LiveConferenceRoom.tsx'
import ProgrammeBrowser, { type Conference } from './ProgrammeBrowser.tsx'
import './ConferenceStudio.css'
import './ConferenceProfessional.css'
import './ConferenceReference.css'
import './ConferenceLandscape.css'
import './MemberConference.css'

export default function MemberConference({
  isAuthenticated,
  onSignIn
}: {
  isAuthenticated: boolean
  onSignIn: () => void
}) {
  const [selected, setSelected] = useState<Conference | null>(null)
  const [broadcastSessionId, setBroadcastSessionId] =
    useState<string | null>(null)
  const [sessionMessage, setSessionMessage] =
    useState('')

  useEffect(() => {
    const roomId = selected?.id

    setBroadcastSessionId(null)
    setSessionMessage('')

    if (!roomId) return

    const controller = new AbortController()

    let requestInProgress = false

    async function discoverSession() {
      if (requestInProgress || controller.signal.aborted) return

      requestInProgress = true

      try {
        const response = await fetch(
          apiPath(
            `conferences/${encodeURIComponent(roomId!)}/tv-session/available`
          ),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        const result = await response.json() as {
          status?: string
          broadcastSessionId?: string | null
          available?: boolean
          message?: string
        }

        if (!response.ok || result.status !== 'success') {
          throw new Error(
            result.message ||
            `TV session discovery failed: HTTP ${response.status}`
          )
        }

        if (controller.signal.aborted) return

        setBroadcastSessionId(
          result.available
            ? result.broadcastSessionId ?? null
            : null
        )

        setSessionMessage(
          result.available
            ? 'Prepared television session available. Not broadcasting.'
            : 'No prepared television session is currently available.'
        )
      } catch (error) {
        if (controller.signal.aborted) return

        setBroadcastSessionId(null)
        setSessionMessage(
          error instanceof Error
            ? error.message
            : 'Television session discovery unavailable.'
        )
      } finally {
        requestInProgress = false
      }
    }

    void discoverSession()

    const refreshInterval = window.setInterval(() => {
      void discoverSession()
    }, 10000)

    return () => {
      window.clearInterval(refreshInterval)
      controller.abort()
    }
  }, [selected?.id])

  return (
    <section className="conference-studio conference-landscape member-conference">
      <div className="conference-landscape-workspace">
        <div className="studio-heading">
          <div>
            <span className="studio-eyebrow">BRIDE CITY CONNECT V2</span>
            <h1>Join a Conference</h1>
            <p>Select a live conference, request admission and participate.</p>
          </div>
        </div>
        <div className="studio-main">
          <ProgrammeBrowser
            selectedRoomId={selected?.id ?? ''}
            onSelectConference={setSelected}
            isAuthenticated={isAuthenticated}
            onSignIn={onSignIn}
          />
          {selected && (
            <p role="status">{sessionMessage}</p>
          )}
          <LiveConferenceRoom
            key={selected?.id ?? 'no-conference'}
            roomId={selected?.id ?? ''}
            broadcastSessionId={broadcastSessionId}
          />
        </div>
      </div>
    </section>
  )
}
