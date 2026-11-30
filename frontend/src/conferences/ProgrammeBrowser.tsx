import { useEffect, useRef, useState } from 'react'
import { apiPath } from '../app-paths'
import './ProgrammeBrowser.css'

export type Conference = {
  id: string
  programmeId: string
  title: string
  status: string
  visibility: string
  accessPolicy: string
  sessionStatus: string
  admissionPolicy: string
  startsAt: string
  endsAt: string
}

type Admission = {
  id: string
  status: string
}

export default function ProgrammeBrowser({
  selectedRoomId,
  onSelectConference,
  onConferenceStatusUpdate,
  isAuthenticated = true,
  onSignIn,
}: {
  selectedRoomId: string
  onSelectConference: (conference: Conference) => void
  onConferenceStatusUpdate?: (conference: Conference) => void
  isAuthenticated?: boolean
  onSignIn?: () => void
}) {
  const selectedRoomIdRef = useRef(selectedRoomId)
  const onStatusUpdateRef = useRef(onConferenceStatusUpdate)

  selectedRoomIdRef.current = selectedRoomId
  onStatusUpdateRef.current = onConferenceStatusUpdate

  const [conferences, setConferences] = useState<Conference[]>([])
  const [loading, setLoading] = useState(true)
  const [busyRoom, setBusyRoom] = useState('')
  const [error, setError] = useState('')
  const [admissions, setAdmissions] =
    useState<Record<string, Admission>>({})
  const [guestNames, setGuestNames] =
    useState<Record<string, string>>({})
  const [guestAdmissions, setGuestAdmissions] =
    useState<Record<string, boolean>>({})

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(apiPath('conferences'), {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal
        })

        if (!response.ok) {
          throw new Error(`Conference listing failed: HTTP ${response.status}`)
        }

        const body = await response.json() as {
          conferences?: Conference[]
        }

        if (!Array.isArray(body.conferences)) {
          throw new Error('Unexpected conference response.')
        }

        if (!controller.signal.aborted) {
          setConferences(body.conferences)

          const selected = body.conferences.find(
            conference => conference.id === selectedRoomIdRef.current
          )

          if (selected) {
            onStatusUpdateRef.current?.(selected)
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error ? cause.message : 'Request failed.'
          )
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void load()

    const refreshTimer = window.setInterval(() => {
      void load()
    }, 15000)

    return () => {
      window.clearInterval(refreshTimer)
      controller.abort()
    }
  }, [])

  async function requestAdmission(roomId: string) {
    if (busyRoom) return

    setBusyRoom(roomId)
    setError('')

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
        apiPath(`conferences/${encodeURIComponent(roomId)}/admission-request`),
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
        admission?: Admission
        message?: string
      }

      if (!response.ok || !body.admission) {
        throw new Error(
          body.message ?? `Admission request failed: HTTP ${response.status}`
        )
      }

      setAdmissions(previous => ({
        ...previous,
        [roomId]: body.admission!
      }))
      const selected = conferences.find(c => c.id === roomId)
      if (
        body.admission.status === 'admitted' &&
        selected &&
        isLive(selected)
      ) onSelectConference(selected)
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Admission request failed.'
      )
    } finally {
      setBusyRoom('')
    }
  }

  async function requestGuestAdmission(
    roomId: string,
    displayName: string
  ) {
    if (busyRoom) return

    setBusyRoom(roomId)
    setError('')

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
        apiPath(`conferences/${encodeURIComponent(roomId)}/guest-admission`),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ displayName })
        }
      )
      const body = await response.json() as {
        admission?: Admission
        message?: string
      }
      if (!response.ok || !body.admission) {
        throw new Error(
          body.message ??
          `Guest admission failed: HTTP ${response.status}`
        )
      }

      setAdmissions(previous => ({
        ...previous,
        [roomId]: body.admission!
      }))
      if (body.admission.status === 'admitted') {
        setGuestAdmissions(previous => ({
          ...previous,
          [roomId]: true
        }))
      }
      const selected = conferences.find(c => c.id === roomId)
      if (
        body.admission.status === 'admitted' &&
        selected &&
        isLive(selected)
      ) onSelectConference(selected)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Guest admission request failed.'
      )
    } finally {
      setBusyRoom('')
    }
  }

  function isLive(conference: Conference): boolean {
    const now = Date.now()
    return conference.status === 'open' &&
      conference.sessionStatus === 'live' &&
      new Date(conference.startsAt).getTime() <= now &&
      new Date(conference.endsAt).getTime() > now
  }

  function isRegistrationOpen(conference: Conference): boolean {
    return conference.visibility === 'public' &&
      conference.accessPolicy === 'registration' &&
      conference.status === 'closed' &&
      conference.sessionStatus === 'scheduled' &&
      new Date(conference.startsAt).getTime() > Date.now()
  }

  function isInvitationAdmissionOpen(conference: Conference): boolean {
    return conference.visibility === 'private' &&
      conference.accessPolicy === 'invite_only' &&
      conference.status === 'closed' &&
      conference.sessionStatus === 'scheduled' &&
      new Date(conference.startsAt).getTime() > Date.now()
  }

  function isGuestAccessOpen(conference: Conference): boolean {
    if (
      conference.visibility !== 'public' ||
      conference.accessPolicy !== 'open_guest'
    ) return false
    if (isLive(conference)) return true

    return conference.status === 'closed' &&
      conference.sessionStatus === 'scheduled' &&
      new Date(conference.startsAt).getTime() > Date.now() &&
      new Date(conference.endsAt).getTime() > Date.now()
  }

  return (
    <section className="programme-browser" aria-label="Available conferences">
      <h3>Available Conferences</h3>

      {loading && <p>Loading conferences...</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && conferences.length === 0 && (
        <p>No conferences available.</p>
      )}

      {!loading && conferences.length > 0 && (
        <ul>
          {conferences.map(conference => {
            const admission = admissions[conference.id]
            const live = isLive(conference)
            const registrationOpen = isRegistrationOpen(conference)
            const invitationAdmissionOpen =
              isInvitationAdmissionOpen(conference)
            const guestAccessOpen = isGuestAccessOpen(conference)

            return (
              <li key={conference.id}>
                <strong>{conference.title}</strong>
                <div>
                  <button
                    type="button"
                    aria-pressed={selectedRoomId === conference.id}
                    onClick={() => onSelectConference(conference)}
                  >
                    {selectedRoomId === conference.id
                      ? 'Selected Conference'
                      : 'Select Conference'}
                  </button>
                </div>
                <p>Room status: {conference.status}</p>
                <p>Session status: {conference.sessionStatus}</p>
                <p>Access: {conference.accessPolicy}</p>
                <p>
                  Scheduled: {new Date(conference.startsAt).toLocaleString()}
                  {' – '}
                  {new Date(conference.endsAt).toLocaleString()}
                </p>

                {admission ? (
                  <p role="status">
                    {admission.status === 'waiting'
                      ? 'Waiting for moderator approval'
                      : admission.status === 'admitted' && !live
                        ? 'Registered; admission is available when the conference is live'
                        : `Admission status: ${admission.status}`}
                  </p>
                ) : !isAuthenticated ? (
                  live || registrationOpen || invitationAdmissionOpen ? (
                    <button
                      type="button"
                      onClick={onSignIn}
                      disabled={!onSignIn}
                    >
                      {live
                        ? 'Sign In to Request Admission'
                        : 'Sign In to Register'}
                    </button>
                  ) : null
                ) : (
                  <button
                    type="button"
                    disabled={
                      Boolean(busyRoom) ||
                      (
                        !live &&
                        !registrationOpen &&
                        !invitationAdmissionOpen
                      )
                    }
                    onClick={() => void requestAdmission(conference.id)}
                  >
                    {busyRoom === conference.id
                      ? 'Submitting request...'
                      : registrationOpen || invitationAdmissionOpen
                        ? 'Register for Programme'
                        : live ? 'Request Admission' : 'Not Live'}
                  </button>
                )}

                {admission?.status === 'admitted' &&
                  live &&
                  !guestAdmissions[conference.id] && (
                  <button
                    type="button"
                    onClick={() => onSelectConference(conference)}
                  >
                    Join Conference
                  </button>
                )}
                {guestAdmissions[conference.id] &&
                  admission?.status === 'admitted' &&
                  live && (
                  <button
                    type="button"
                    onClick={() => onSelectConference(conference)}
                  >
                    Join as Guest
                  </button>
                )}

                {guestAccessOpen && (
                  <form
                    onSubmit={event => {
                      event.preventDefault()
                      void requestGuestAdmission(
                        conference.id,
                        guestNames[conference.id] ?? ''
                      )
                    }}
                  >
                    <label>
                      Guest display name
                      <input
                        required
                        minLength={2}
                        maxLength={100}
                        value={guestNames[conference.id] ?? ''}
                        onChange={event => setGuestNames(previous => ({
                          ...previous,
                          [conference.id]: event.target.value
                        }))}
                      />
                    </label>
                    <button
                      type="submit"
                      disabled={Boolean(busyRoom)}
                    >
                      {busyRoom === conference.id
                        ? 'Submitting...'
                        : live ? 'Join as Guest' : 'Register as Guest'}
                    </button>
                  </form>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
