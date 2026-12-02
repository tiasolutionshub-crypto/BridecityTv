import { useState, type FormEvent } from 'react'
import { apiPath } from '../../app-paths'

export default function InvitationAcceptance() {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    const invitationToken = token.trim()

    if (!invitationToken) {
      setError('Please enter your invitation token.')
      return
    }

    setBusy(true)
    setError('')
    setSuccess('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        { credentials: 'include', cache: 'no-store' }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to initialize secure request.')
      }

      const csrf = await csrfResponse.json()

      if (typeof csrf.csrfToken !== 'string') {
        throw new Error('Security token missing.')
      }

      const response = await fetch(
        apiPath('invitations/accept'),
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            token: invitationToken
          })
        }
      )

      const result = await response.json().catch(() => null)

      if (!response.ok) {
        throw new Error(
          result?.message ||
          `Invitation acceptance failed (${response.status}).`
        )
      }

      setToken('')
      setSuccess(
        'Invitation accepted successfully. ' +
        'Programme access remains subject to conference admission.'
      )
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Unable to accept invitation.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="invitation-acceptance dashboard-invitation">
      <h2>Accept Programme Invitation</h2>

      <p>
        Enter the invitation token provided by your
        programme moderator.
      </p>

      <form onSubmit={accept}>
        <label htmlFor="member-invitation-token">
          Invitation Token
        </label>

        <input
          id="member-invitation-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          required
          value={token}
          onChange={event => setToken(event.target.value)}
          placeholder="Enter invitation token"
          style={{
            display: 'block',
            width: '100%',
            maxWidth: 520,
            padding: 12,
            marginTop: 8,
            marginBottom: 14,
            boxSizing: 'border-box'
          }}
        />

        <button
          className="primary-button"
          type="submit"
          disabled={busy}
        >
          {busy ? 'Accepting...' : 'Accept Invitation'}
        </button>
      </form>

      {error && (
        <p role="alert" style={{ color: '#b42318' }}>
          {error}
        </p>
      )}

      {success && (
        <p role="status">
          {success}
        </p>
      )}
    </section>
  )
}
