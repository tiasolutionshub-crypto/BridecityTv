import './WaitingParticipants.css'
import { useCallback, useEffect, useState } from 'react'
import { apiPath } from '../../app-paths'


type WaitingAdmission = {
  id: string
  displayName: string
  role: string
  status: string
}

type ApiResponse = {
  status?: string
  admissions?: WaitingAdmission[]
  message?: string
}

export default function WaitingParticipants({ roomId }: { roomId: string }) {
  const [admissions, setAdmissions] =
    useState<WaitingAdmission[]>([])
  const [loading, setLoading] = useState(false)
  const [authorized, setAuthorized] = useState(false)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadAdmissions = useCallback(async () => {
    if (!roomId) return
    try {
      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(roomId)}/waiting-admissions`
        ),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (response.status === 401 || response.status === 403) {
        setAuthorized(false)
        setAdmissions([])
        setError('')
        return
      }

      const body = await response.json() as ApiResponse

      if (!response.ok || !Array.isArray(body.admissions)) {
        throw new Error(
          body.message ??
          `Waiting list failed: HTTP ${response.status}`
        )
      }

      setAdmissions(body.admissions)
      setAuthorized(true)
      setError('')
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to load waiting participants.'
      )
    } finally {
      setLoading(false)
    }
  }, [roomId])

  useEffect(() => {
    setAdmissions([])
    setAuthorized(false)
    setError('')
    setNotice('')
    setLoading(Boolean(roomId))
    if (roomId) void loadAdmissions()
  }, [roomId, loadAdmissions])

  async function decide(
    admissionId: string,
    decision: 'admitted' | 'denied'
  ) {
    if (busyId || !roomId) return

    setBusyId(admissionId)
    setError('')
    setNotice('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain security token.')
      }

      const csrfBody = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrfBody.csrfToken) {
        throw new Error('Security token missing.')
      }

      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(roomId)}/admissions/${encodeURIComponent(admissionId)}/decision`
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrfBody.csrfToken
          },
          body: JSON.stringify({ decision })
        }
      )

      const body = await response.json() as ApiResponse

      if (!response.ok) {
        throw new Error(
          body.message ??
          `Admission decision failed: HTTP ${response.status}`
        )
      }

      setNotice(
        decision === 'admitted'
          ? 'Participant approved successfully.'
          : 'Participant admission denied.'
      )

      await loadAdmissions()
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to complete admission decision.'
      )
    } finally {
      setBusyId('')
    }
  }

  if (!roomId) return null

  if (loading) {
    return <p>Checking moderator admission permissions...</p>
  }

  if (!authorized && !error) {
    return null
  }

  return (
    <section className="waiting-room" aria-label="Waiting participants">
      <header className="waiting-room-header">
        <div className="waiting-room-heading">
          <div className="waiting-room-icon" aria-hidden="true">♙</div>
          <div>
            <h3>Waiting Room</h3>
            <p>Review participant admission requests</p>
          </div>
        </div>
        <span className="waiting-room-count">
          {admissions.length} pending
        </span>
      </header>

      {error && <p className="waiting-room-error" role="alert">{error}</p>}
      {notice && <p className="waiting-room-notice" role="status">{notice}</p>}

      {authorized && (
        <>
          {admissions.length === 0 ? (
            <div className="waiting-room-empty">
              <span aria-hidden="true">✓</span>
              <strong>All caught up</strong>
              <p>No participants currently waiting for approval.</p>
            </div>
          ) : (
            <div className="waiting-room-list">
              {admissions.map(admission => (
                <article className="waiting-room-person" key={admission.id}>
                  <div className="waiting-room-person-details">
                    <div className="waiting-room-avatar" aria-hidden="true">
                      {admission.displayName.charAt(0).toUpperCase()}
                    </div>
                    <div className="waiting-room-person-name">
                      <strong>{admission.displayName}</strong>
                      <span>{admission.role}</span>
                    </div>
                    <span className="waiting-room-status">Waiting</span>
                  </div>

                  <div className="waiting-room-actions">
                    <button
                      className="waiting-room-approve"
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void decide(admission.id, 'admitted')}
                    >
                      {busyId === admission.id ? 'Processing...' : '✓ Approve'}
                    </button>
                    <button
                      className="waiting-room-deny"
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void decide(admission.id, 'denied')}
                    >
                      Deny
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}

          <footer className="waiting-room-footer">
            <button
              type="button"
              disabled={Boolean(busyId)}
              onClick={() => {
                setLoading(true)
                void loadAdmissions()
              }}
            >
              ↻ Refresh waiting list
            </button>
          </footer>
        </>
      )}
    </section>
  )
}
