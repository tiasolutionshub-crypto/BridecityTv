import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { apiPath } from './app-paths'
import './Administration.css'

type Application = {
  id: string
  organization: string | null
  motivation: string
  status: string
  created_at: string
  reviewed_at: string | null
  decision_note: string | null
}

type ApplicationsResponse = {
  status?: string
  message?: string
  applications?: Application[]
}

async function csrfToken(): Promise<string> {
  const response = await fetch(apiPath('auth/csrf-token'), {
    credentials: 'same-origin',
    cache: 'no-store',
  })
  const data = await response.json() as { csrfToken?: string; message?: string }
  if (!response.ok || !data.csrfToken) {
    throw new Error(data.message || 'Unable to initialize the security token.')
  }
  return data.csrfToken
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

export default function ModeratorApplications() {
  const [applications, setApplications] = useState<Application[]>([])
  const [organization, setOrganization] = useState('')
  const [motivation, setMotivation] = useState('')
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [notice, setNotice] = useState('')
  const hasPendingApplication = applications.some(
    application => application.status === 'pending',
  )

  const loadApplications = useCallback(async () => {
    setLoading(true)
    setHistoryError('')
    try {
      const response = await fetch(apiPath('moderator/applications'), {
        credentials: 'same-origin',
        cache: 'no-store',
      })
      const data = await response.json() as ApplicationsResponse
      if (!response.ok || data.status === 'error') {
        throw new Error(data.message || `Unable to load applications (${response.status}).`)
      }
      if (!Array.isArray(data.applications)) {
        throw new Error('The server returned an invalid application history.')
      }
      setApplications(data.applications)
    } catch (err) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load application history.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadApplications()
  }, [loadApplications])

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (loading || historyError || hasPendingApplication) {
      setError(
        hasPendingApplication
          ? 'Your pending application is awaiting administrative review.'
          : 'Application history must load successfully before you can apply.',
      )
      return
    }

    if (motivation.trim().length < 20 || motivation.trim().length > 2000) {
      setError('Your motivation must contain 20–2,000 characters.')
      return
    }
    if (organization.trim().length > 200) {
      setError('Organization must be 200 characters or fewer.')
      return
    }

    setSubmitting(true)
    try {
      const token = await csrfToken()
      const response = await fetch(apiPath('moderator/applications'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'csrf-token': token,
        },
        body: JSON.stringify({
          organization: organization.trim() || null,
          motivation: motivation.trim(),
        }),
      })
      const data = await response.json() as { status?: string; message?: string }
      if (!response.ok || data.status === 'error') {
        throw new Error(data.message || `Application submission failed (${response.status}).`)
      }
      setOrganization('')
      setMotivation('')
      setNotice('Your moderator application has been submitted.')
      await loadApplications()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit your application.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="admin-panel moderator-application-panel" aria-labelledby="moderator-application-heading">
      <div className="admin-panel-heading">
        <div>
          <h2 id="moderator-application-heading">Moderator application</h2>
          <p>Tell us about your organization and why you would like to moderate.</p>
        </div>
      </div>
      {notice && <p className="admin-alert admin-alert-success" role="status">{notice}</p>}
      {error && <p className="admin-alert admin-alert-error" role="alert">{error}</p>}
      {loading && <p className="admin-alert" role="status">Checking your application history before enabling submissions…</p>}
      {historyError && (
        <div className="admin-application-history-error">
          <p className="admin-alert admin-alert-error" role="alert">
            Application history could not be verified. Submissions are disabled until it loads successfully.
          </p>
          <button type="button" className="secondary-button" disabled={loading} onClick={() => void loadApplications()}>
            {loading ? 'Loading…' : 'Retry application history'}
          </button>
        </div>
      )}
      {hasPendingApplication && (
        <p className="admin-alert moderator-pending-notice" role="status">
          Your moderator application is awaiting administrative review. You can apply again if this application is rejected or withdrawn.
        </p>
      )}
      {!hasPendingApplication && (
        <form className="moderator-application-form" onSubmit={event => void submitApplication(event)}>
          <label htmlFor="moderator-organization">Organization <span>(optional)</span></label>
          <input id="moderator-organization" value={organization} maxLength={200} disabled={loading || Boolean(historyError) || submitting} onChange={event => setOrganization(event.target.value)} />
          <label htmlFor="moderator-motivation">Why are you applying? <span>(20–2,000 characters)</span></label>
          <textarea id="moderator-motivation" value={motivation} minLength={20} maxLength={2000} required rows={6} disabled={loading || Boolean(historyError) || submitting} onChange={event => setMotivation(event.target.value)} />
          <span className="admin-subtext">{motivation.trim().length}/2,000 characters</span>
          <button type="submit" className="primary-button" disabled={loading || Boolean(historyError) || submitting}>{submitting ? 'Submitting…' : 'Submit application'}</button>
        </form>
      )}

      <div className="moderator-history">
        <h3>Your application history</h3>
        {loading && <p role="status">Loading your application history…</p>}
        {historyError || loading ? null : applications.length === 0 ? (
          <p className="admin-empty">You have not submitted a moderator application.</p>
        ) : (
          <div className="admin-application-list">
            {applications.map(application => (
              <article className="admin-application" key={application.id}>
                <div className="admin-application-heading">
                  <div><h4>{application.organization || 'Moderator application'}</h4><span className="admin-subtext">Submitted {formatDate(application.created_at)}</span></div>
                  <span className={`admin-status admin-status-${application.status}`}>{application.status}</span>
                </div>
                <p className="admin-motivation">{application.motivation}</p>
                {application.reviewed_at && <p className="admin-subtext">Reviewed {formatDate(application.reviewed_at)}</p>}
                {application.decision_note && <p className="admin-decision-note"><strong>Decision note:</strong> {application.decision_note}</p>}
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
