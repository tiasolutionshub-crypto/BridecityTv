import { useCallback, useEffect, useState } from 'react'
import { apiPath } from '../../app-paths'
import {
  ProgrammeManagement,
  type ProgrammeOverviewState
} from './ProgrammeManagement.tsx'
import InvitationManagement from './InvitationManagement.tsx'
import './ModeratorWorkspace.css'

type VisibleConference = {
  id: string
  programmeId: string
  title: string
  status: string
  sessionStatus: string
  startsAt: string
  endsAt: string
  timezone: string
}

type ScheduleView = 'all' | 'upcoming' | 'in-progress' | 'completed'
type ConferenceView = ScheduleView | 'unknown'

function programmeTimeView(
  conference: VisibleConference,
  now: number,
): ConferenceView {
  const start = new Date(conference.startsAt).getTime()
  const end = new Date(conference.endsAt).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'unknown'
  if (now < start) return 'upcoming'
  if (now > end) return 'completed'
  return 'in-progress'
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Schedule unavailable'
    : date.toLocaleString()
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback
}

function formatCount(value: string | undefined): string {
  return value
    ? value.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : '0'
}

export default function ModeratorWorkspace({
  onOpenConferences,
}: {
  onOpenConferences: () => void
}) {
  const [programmeOverview, setProgrammeOverview] =
    useState<ProgrammeOverviewState>({
      counts: null,
      loading: true,
      error: ''
    })
  const [conferences, setConferences] = useState<VisibleConference[]>([])
  const [conferencesLoading, setConferencesLoading] = useState(true)
  const [conferencesError, setConferencesError] = useState('')
  const [scheduleView, setScheduleView] = useState<ScheduleView>('all')
  const [refreshKey, setRefreshKey] = useState(0)
  const now = Date.now()

  const updateProgrammeOverview = useCallback(
    (overview: ProgrammeOverviewState) => setProgrammeOverview(overview),
    [],
  )
  const refreshConferences = useCallback(
    () => setRefreshKey(value => value + 1),
    [],
  )

  useEffect(() => {
    const controller = new AbortController()

    async function loadVisibleConferences() {
      setConferencesLoading(true)
      setConferencesError('')
      try {
        const response = await fetch(apiPath('conferences'), {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        })
        const body = await response.json() as {
          status?: string
          message?: string
          conferences?: VisibleConference[]
        }
        if (!response.ok || body.status === 'error') {
          throw new Error(body.message || `Conference listing failed (${response.status}).`)
        }
        if (!Array.isArray(body.conferences)) {
          throw new Error('The server returned an invalid conference listing.')
        }
        if (!controller.signal.aborted) setConferences(body.conferences)
      } catch (error) {
        if (!controller.signal.aborted) {
          setConferencesError(errorMessage(error, 'Unable to load available conferences.'))
        }
      } finally {
        if (!controller.signal.aborted) setConferencesLoading(false)
      }
    }

    void loadVisibleConferences()

    return () => controller.abort()
  }, [refreshKey])

  const upcomingConferenceCount = conferences.filter(
    conference => programmeTimeView(conference, now) === 'upcoming',
  ).length
  const completedConferenceCount = conferences.filter(
    conference => programmeTimeView(conference, now) === 'completed',
  ).length
  const visibleConferences = conferences.filter(conference => {
    const view = programmeTimeView(conference, now)
    return scheduleView === 'all' || scheduleView === view
  })

  return (
    <section className="moderator-workspace">
      <header className="moderator-header">
        <span className="moderator-eyebrow">BRIDE CITY CONNECT V2</span>
        <h1>Moderator Workspace</h1>
        <p>Manage your programme drafts, invitations, and conference sessions.</p>
      </header>

      <nav className="moderator-nav" aria-label="Moderator workspace navigation">
        <a href="#moderator-overview">Overview</a>
        <a href="#moderator-programmes">Programmes</a>
        <a href="#moderator-invitations">Invitations</a>
        <button type="button" className="moderator-nav-primary" onClick={onOpenConferences}>
          Conference Studio &amp; participants
        </button>
      </nav>

      <section className="moderator-overview" id="moderator-overview" aria-labelledby="moderator-overview-title">
        <div className="moderator-overview-heading">
          <div>
            <h2 id="moderator-overview-title">Workspace overview</h2>
            <p>Live information from your authorized programme and conference listings.</p>
          </div>
          <button type="button" className="moderator-refresh" disabled={conferencesLoading} onClick={refreshConferences}>
            {conferencesLoading ? 'Refreshing…' : 'Refresh conferences'}
          </button>
        </div>

        <div className="moderator-summary-grid" aria-label="Programme overview counts">
          <article className="moderator-summary-card">
            <span>Programmes owned by you</span>
            <strong>{programmeOverview.loading ? '…' : programmeOverview.error ? '—' : formatCount(programmeOverview.counts?.total)}</strong>
            <small>All stored programme statuses</small>
          </article>
          <article className="moderator-summary-card">
            <span>Upcoming by schedule</span>
            <strong>{programmeOverview.loading ? '…' : programmeOverview.error ? '—' : formatCount(programmeOverview.counts?.schedule.upcoming)}</strong>
            <small>Date-derived; does not replace stored status</small>
          </article>
          <article className="moderator-summary-card">
            <span>Within scheduled period</span>
            <strong>{programmeOverview.loading ? '…' : programmeOverview.error ? '—' : formatCount(programmeOverview.counts?.schedule.inProgress)}</strong>
            <small>Date-derived; does not replace session state</small>
          </article>
          <article className="moderator-summary-card">
            <span>Scheduled period elapsed</span>
            <strong>{programmeOverview.loading ? '…' : programmeOverview.error ? '—' : formatCount(programmeOverview.counts?.schedule.completed)}</strong>
            <small>Date-derived from owned programme times</small>
          </article>
          {programmeOverview.counts?.byStatus.map(item => (
            <article className="moderator-summary-card" key={item.status}>
              <span>Stored status: {item.status}</span>
              <strong>{formatCount(item.count)}</strong>
              <small>Programmes owned by you</small>
            </article>
          ))}
        </div>

        <div className="moderator-overview-columns">
          <section className="moderator-overview-list" aria-labelledby="moderator-draft-overview">
            <h3 id="moderator-draft-overview">My programme counts</h3>
            {programmeOverview.error && <p className="moderator-alert moderator-alert-error" role="alert">{programmeOverview.error}</p>}
            {programmeOverview.loading ? <p role="status">Loading owned programme totals…</p> : programmeOverview.error ? null : !programmeOverview.counts || programmeOverview.counts.total === '0' ? (
              <p className="moderator-empty">You have not created any programmes yet.</p>
            ) : (
              <ul className="moderator-programme-count-list">
                {programmeOverview.counts.byStatus.map(item => (
                  <li key={item.status}>
                    <span>Stored status: {item.status}</span>
                    <strong>{formatCount(item.count)}</strong>
                  </li>
                ))}
              </ul>
            )}
            <a className="moderator-text-link" href="#moderator-programmes">Search and manage all your programmes</a>
          </section>

          <section className="moderator-overview-list" aria-labelledby="moderator-conference-overview">
            <div className="moderator-list-heading">
              <div>
                <h3 id="moderator-conference-overview">Published programmes &amp; conferences</h3>
                <p>{conferences.length} published conference records visible to this account; the listing can include programmes managed by other moderators.</p>
              </div>
              <label>
                Schedule
                <select value={scheduleView} onChange={event => setScheduleView(event.target.value as ScheduleView)}>
                  <option value="all">All</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="in-progress">Within scheduled period</option>
                  <option value="completed">Scheduled period elapsed</option>
                </select>
              </label>
            </div>
            {conferencesError && <p className="moderator-alert moderator-alert-error" role="alert">{conferencesError}</p>}
            {conferencesLoading ? <p role="status">Loading published conferences…</p> : conferencesError ? null : visibleConferences.length === 0 ? (
              <p className="moderator-empty">No visible published conferences match this schedule view.</p>
            ) : (
              <ul className="moderator-record-list moderator-conference-list">
                {visibleConferences.map(conference => (
                  <li key={conference.id}>
                    <div>
                      <strong>{conference.title}</strong>
                      <span className="moderator-record-status">Published</span>
                      <span className="moderator-record-status">Session: {conference.sessionStatus}</span>
                      <span className="moderator-record-status">Room: {conference.status}</span>
                    </div>
                    <span>{formatDate(conference.startsAt)} – {formatDate(conference.endsAt)} · {conference.timezone || 'programme time zone'}</span>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="moderator-text-link moderator-link-button" onClick={onOpenConferences}>
              Open Conference Studio and participant management
            </button>
            {!conferencesError && !conferencesLoading && (
              <p className="moderator-data-note">
                This visible-conference listing includes {upcomingConferenceCount} upcoming and {completedConferenceCount} records with elapsed scheduled periods. Room and session states above are backend values.
              </p>
            )}
          </section>
        </div>
      </section>

      <div className="moderator-content">
        <section id="moderator-programmes" className="moderator-workspace-section" aria-label="Programme management">
          <ProgrammeManagement
            onOverviewUpdate={updateProgrammeOverview}
            onProgrammeMutation={refreshConferences}
          />
        </section>
        <section id="moderator-invitations" className="moderator-workspace-section" aria-label="Invitation management">
          <InvitationManagement />
        </section>
      </div>
    </section>
  )
}
