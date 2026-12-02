import { useEffect, useState, type FormEvent } from 'react'
import { apiPath } from '../../app-paths'

type OwnedProgramme = {
  id: string
  title: string
  status: string
}

type IssuedInvitation = {
  invitationId: string
  programmeId: string
  recipientEmail: string
  expiresInDays: number
  deliveryStatus: string
  token: string
}

export default function InvitationManagement() {
  const [programmes, setProgrammes] = useState<OwnedProgramme[]>([])
  const [programmeId, setProgrammeId] = useState('')
  const [programmesLoading, setProgrammesLoading] = useState(true)
  const [programmeError, setProgrammeError] = useState('')
  const [programmePage, setProgrammePage] = useState(1)
  const [hasMoreProgrammes, setHasMoreProgrammes] = useState(false)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [invitationAction, setInvitationAction] =
    useState<'issue' | 'reissue'>('issue')
  const [error, setError] = useState('')
  const [invitation, setInvitation] =
    useState<IssuedInvitation | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadProgrammes() {
      setProgrammesLoading(true)
      setProgrammeError('')
      try {
        const query = new URLSearchParams({
          page: String(programmePage),
          limit: '100'
        })
        const response = await fetch(
          apiPath(`programmes/mine?${query.toString()}`),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )
        const result = await response.json() as {
          status?: string
          message?: string
          programmes?: OwnedProgramme[]
          pagination?: { hasMore?: boolean }
        }
        if (!response.ok || result.status === 'error') {
          throw new Error(
            result.message ||
            `Programme listing failed (${response.status}).`
          )
        }
        if (
          !Array.isArray(result.programmes) ||
          typeof result.pagination?.hasMore !== 'boolean'
        ) {
          throw new Error('Unexpected programme listing response.')
        }
        if (controller.signal.aborted) return
        const eligible = result.programmes.filter(programme =>
          programme.status === 'draft' ||
          programme.status === 'published'
        )
        setProgrammes(eligible)
        setHasMoreProgrammes(result.pagination.hasMore)
        setProgrammeId(current =>
          eligible.some(programme => programme.id === current)
            ? current
            : eligible[0]?.id ?? ''
        )
      } catch (cause) {
        if (!controller.signal.aborted) {
          setProgrammes([])
          setProgrammeId('')
          setHasMoreProgrammes(false)
          setProgrammeError(
            cause instanceof Error
              ? cause.message
              : 'Unable to load owned programmes.'
          )
        }
      } finally {
        if (!controller.signal.aborted) setProgrammesLoading(false)
      }
    }

    void loadProgrammes()
    return () => controller.abort()
  }, [programmePage])

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await submitInvitation(false)
  }

  async function reissue() {
    if (busy) return

    if (!window.confirm(
      'Reissue this invitation? The previous invitation token will be revoked.'
    )) return

    await submitInvitation(true)
  }

  async function submitInvitation(replacing: boolean) {
    if (busy) return

    setBusy(true)
    setError('')
    setInvitation(null)

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        { credentials: 'include', cache: 'no-store' }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token.')
      }

      const csrf = await csrfResponse.json()

      if (typeof csrf.csrfToken !== 'string') {
        throw new Error('CSRF token missing.')
      }

      const response = await fetch(
        apiPath(
          `programmes/${encodeURIComponent(
            programmeId.trim()
          )}/invitations${replacing ? '/reissue' : ''}`
        ),
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            email: email.trim().toLowerCase()
          })
        }
      )

      const result = await response.json().catch(() => null)

      if (!response.ok) {
        throw new Error(
          result?.message ||
          `Invitation request failed (${response.status}).`
        )
      }

      if (
        typeof result?.invitation?.invitationId !== 'string' ||
        typeof result?.invitation?.token !== 'string'
      ) {
        throw new Error('Unexpected invitation response.')
      }

      setInvitationAction(replacing ? 'reissue' : 'issue')
      setInvitation(result.invitation)
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Invitation issuance failed.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="invitation-management">
      <h2>Programme Invitations</h2>
      <p>
        Issue invitations to verified members for
        programmes you manage. Reissue an existing pending
        invitation when its original token has been lost.
        Reissuing revokes the previous token.
      </p>

      {programmesLoading && <p role="status">Loading your programmes…</p>}
      {programmeError && <p role="alert">{programmeError}</p>}
      {!programmesLoading && !programmeError && programmes.length === 0 && (
        <p>No draft or published programmes are available for invitations.</p>
      )}
      {!programmesLoading && !programmeError &&
        (programmePage > 1 || hasMoreProgrammes) && (
          <nav aria-label="Programme selection pages">
            <button
              type="button"
              disabled={programmePage <= 1}
              onClick={() => setProgrammePage(page => page - 1)}
            >
              Previous programmes
            </button>
            <span>Page {programmePage}</span>
            <button
              type="button"
              disabled={!hasMoreProgrammes}
              onClick={() => setProgrammePage(page => page + 1)}
            >
              More programmes
            </button>
          </nav>
        )}

      <form onSubmit={issue}>
        <label>
          Programme
          <select
            required
            disabled={programmesLoading || Boolean(programmeError) || programmes.length === 0}
            value={programmeId}
            onChange={event => setProgrammeId(event.target.value)}
          >
            {programmes.map(programme => (
              <option key={programme.id} value={programme.id}>
                {programme.title} — {programme.status}
              </option>
            ))}
          </select>
        </label>

        <label>
          Recipient Email
          <input
            type="email"
            required
            placeholder="member@example.com"
            value={email}
            onChange={event =>
              setEmail(event.target.value)
            }
          />
        </label>

        <button
          type="submit"
          disabled={busy || programmesLoading || Boolean(programmeError) || !programmeId}
        >
          {busy ? 'Processing...' : 'Issue Invitation'}
        </button>

        <button
          type="button"
          disabled={busy || programmesLoading || Boolean(programmeError) || !programmeId || !email.trim()}
          onClick={reissue}
        >
          Reissue Invitation
        </button>
      </form>

      {error && <p role="alert">{error}</p>}

      {invitation && (
        <div className="invitation-result" role="status">
          <h3>
            {invitationAction === 'reissue'
              ? 'Invitation Reissued Successfully'
              : 'Invitation Issued Successfully'}
          </h3>
          <p><strong>Recipient:</strong> {invitation.recipientEmail}</p>
          <p><strong>Expires in:</strong> {invitation.expiresInDays} days</p>
          <p><strong>Delivery:</strong> Not sent</p>
          <p>
            The invitation token is available to the
            moderator but has not been emailed or accepted.
          </p>
          <button
            type="button"
            onClick={() =>
              navigator.clipboard.writeText(invitation.token)
            }
          >
            Copy Invitation Token
          </button>
        </div>
      )}
    </section>
  )
}
