import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { apiPath } from './app-paths'
import './Administration.css'

type Capabilities = {
  isSuperAdmin: boolean
  isAdmin: boolean
  canManageUsers: boolean
  canManageModerators: boolean
  canManageAdministrators: boolean
  canManageTvDirectors: boolean
}

type ManagedRole = 'admin' | 'approved_moderator' | 'tv_director'
type Tab = 'users' | 'applications' | 'audit'

type Pagination = {
  page: number
  limit: number
  hasMore: boolean
}

type ManagedUser = {
  id: string
  email: string
  displayName: string
  status: string
  emailVerified: boolean
  roles: string[]
}

type ModeratorApplication = {
  id: string
  applicant_id: string
  display_name: string
  email: string
  account_status: string
  organization: string | null
  motivation: string
  status: string
  created_at: string
  reviewed_at: string | null
  decision_note: string | null
}

type AuditEvent = {
  id: string
  actor_id: string | null
  actor_name: string | null
  action: string
  resource_type: string
  resource_id: string
  details: unknown
  created_at: string
}

type ApiEnvelope = {
  status?: string
  message?: string
}

type ListResponse = ApiEnvelope & {
  [key: string]: unknown
  pagination?: Pagination
}

const auditActions = [
  'admin.role.approved',
  'admin.role.revoked',
  'admin.user.suspended',
  'admin.user.reactivated',
  'admin.moderator.approved',
  'admin.moderator.rejected',
  'admin.super_admin.initialized',
]

async function getCsrfToken(): Promise<string> {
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

async function apiRequest<T extends ApiEnvelope>(
  endpoint: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(apiPath(endpoint), {
    credentials: 'same-origin',
    cache: 'no-store',
    ...init,
  })
  let data: T
  try {
    data = await response.json() as T
  } catch {
    throw new Error(`The server returned an unreadable response (${response.status}).`)
  }

  if (!response.ok || data.status === 'error') {
    throw new Error(data.message || `Request failed (${response.status}).`)
  }
  return data
}

async function postJson<T extends ApiEnvelope>(
  endpoint: string,
  payload: unknown,
): Promise<T> {
  const csrfToken = await getCsrfToken()
  return apiRequest<T>(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'csrf-token': csrfToken,
    },
    body: JSON.stringify(payload),
  })
}

function queryString(values: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams()
  Object.entries(values).forEach(([key, value]) => {
    if (value !== undefined && value !== '') params.set(key, String(value))
  })
  return params.toString()
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

export default function AdminDashboard({ currentUserId }: { currentUserId: string }) {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null)
  const [capabilityLoading, setCapabilityLoading] = useState(true)
  const [capabilityError, setCapabilityError] = useState('')
  const [tab, setTab] = useState<Tab>('users')
  const [refreshKey, setRefreshKey] = useState(0)
  const [notice, setNotice] = useState('')
  const [operationError, setOperationError] = useState('')

  const [userSearchInput, setUserSearchInput] = useState('')
  const [userSearch, setUserSearch] = useState('')
  const [userPage, setUserPage] = useState(1)
  const [users, setUsers] = useState<ManagedUser[]>([])
  const [usersPagination, setUsersPagination] = useState<Pagination | null>(null)
  const [usersLoading, setUsersLoading] = useState(false)
  const [usersError, setUsersError] = useState('')
  const [selectedRoles, setSelectedRoles] = useState<Record<string, ManagedRole>>({})
  const [busyUserId, setBusyUserId] = useState('')

  const [applicationStatus, setApplicationStatus] = useState('pending')
  const [applicationPage, setApplicationPage] = useState(1)
  const [applications, setApplications] = useState<ModeratorApplication[]>([])
  const [applicationsPagination, setApplicationsPagination] = useState<Pagination | null>(null)
  const [applicationsLoading, setApplicationsLoading] = useState(false)
  const [applicationsError, setApplicationsError] = useState('')
  const [busyApplicationId, setBusyApplicationId] = useState('')

  const [auditDraft, setAuditDraft] = useState({
    action: '',
    resourceType: '',
    from: '',
    to: '',
  })
  const [auditFilters, setAuditFilters] = useState(auditDraft)
  const [auditPage, setAuditPage] = useState(1)
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([])
  const [auditPagination, setAuditPagination] = useState<Pagination | null>(null)
  const [auditScope, setAuditScope] = useState('')
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditError, setAuditError] = useState('')

  useEffect(() => {
    let active = true
    setCapabilityLoading(true)
    setCapabilityError('')
    void apiRequest<ApiEnvelope & { capabilities?: Capabilities }>(
      'admin/capabilities',
    ).then(data => {
      if (!data.capabilities) throw new Error('Administrative capabilities were not returned.')
      if (active) setCapabilities(data.capabilities)
    }).catch(error => {
      if (active) setCapabilityError(error instanceof Error ? error.message : 'Unable to load administrative access.')
    }).finally(() => {
      if (active) setCapabilityLoading(false)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!capabilities?.canManageUsers || tab !== 'users') return
    let active = true
    setUsersLoading(true)
    setUsersError('')
    const query = queryString({ search: userSearch, page: userPage })
    void apiRequest<ListResponse>(`admin/users?${query}`)
      .then(data => {
        if (!Array.isArray(data.users) || !data.pagination) {
          throw new Error('The server returned an invalid user listing.')
        }
        if (active) {
          setUsers(data.users as ManagedUser[])
          setUsersPagination(data.pagination)
        }
      }).catch(error => {
        if (active) setUsersError(error instanceof Error ? error.message : 'Unable to load users.')
      }).finally(() => {
        if (active) setUsersLoading(false)
      })
    return () => { active = false }
  }, [capabilities, tab, userSearch, userPage, refreshKey])

  useEffect(() => {
    if (!capabilities?.canManageModerators || tab !== 'applications') return
    let active = true
    setApplicationsLoading(true)
    setApplicationsError('')
    const query = queryString({ status: applicationStatus, page: applicationPage })
    void apiRequest<ListResponse>(
      `admin/moderator-applications?${query}`,
    ).then(data => {
      if (!Array.isArray(data.applications) || !data.pagination) {
        throw new Error('The server returned an invalid application listing.')
      }
      if (active) {
        setApplications(data.applications as ModeratorApplication[])
        setApplicationsPagination(data.pagination)
      }
    }).catch(error => {
      if (active) setApplicationsError(error instanceof Error ? error.message : 'Unable to load applications.')
    }).finally(() => {
      if (active) setApplicationsLoading(false)
    })
    return () => { active = false }
  }, [capabilities, tab, applicationStatus, applicationPage, refreshKey])

  useEffect(() => {
    if (!capabilities?.canManageUsers || tab !== 'audit') return
    let active = true
    setAuditLoading(true)
    setAuditError('')
    const query = queryString({ ...auditFilters, page: auditPage })
    void apiRequest<ListResponse>(`admin/audit-events?${query}`)
      .then(data => {
        if (!Array.isArray(data.events) || !data.pagination) {
          throw new Error('The server returned an invalid audit listing.')
        }
        if (active) {
          setAuditEvents(data.events as AuditEvent[])
          setAuditPagination(data.pagination)
          setAuditScope(typeof data.scope === 'string' ? data.scope : '')
        }
      }).catch(error => {
        if (active) setAuditError(error instanceof Error ? error.message : 'Unable to load audit events.')
      }).finally(() => {
        if (active) setAuditLoading(false)
      })
    return () => { active = false }
  }, [capabilities, tab, auditFilters, auditPage, refreshKey])

  const roleOptions = useMemo(() => {
    if (!capabilities) return []
    const options: ManagedRole[] = []
    if (capabilities.canManageModerators) options.push('approved_moderator')
    if (capabilities.canManageAdministrators) options.push('admin')
    if (capabilities.canManageTvDirectors) options.push('tv_director')
    return options
  }, [capabilities])

  function showSuccess(message: string) {
    setOperationError('')
    setNotice(message)
  }

  function showError(error: unknown) {
    setNotice('')
    setOperationError(error instanceof Error ? error.message : 'The administrative operation failed.')
  }

  async function changeRole(user: ManagedUser) {
    const role = selectedRoles[user.id] ?? roleOptions[0]
    if (!role || user.id === currentUserId) return
    const assigned = user.roles.includes(role)
    const action = assigned ? 'revoke' : 'approve'
    const applicationDisclosure =
      !assigned && role === 'approved_moderator'
        ? ' If a pending moderator application exists, assigning this role will also approve it and record you as the reviewer.'
        : ''
    const confirmation = assigned
      ? `Revoke ${role.replaceAll('_', ' ')} from ${user.displayName}?`
      : `Assign ${role.replaceAll('_', ' ')} to ${user.displayName}?${applicationDisclosure}`
    if (!window.confirm(confirmation)) return

    setBusyUserId(user.id)
    setOperationError('')
    setNotice('')
    try {
      const response = await postJson<
        ApiEnvelope & {
          result?: { applicationResolved?: boolean }
        }
      >(`admin/users/${encodeURIComponent(user.id)}/roles`, { role, action })
      const applicationNotice = response.result?.applicationResolved
        ? ' The pending moderator application was also approved.'
        : ''
      showSuccess(`${role.replaceAll('_', ' ')} ${assigned ? 'revoked from' : 'assigned to'} ${user.displayName}.${applicationNotice}`)
      setRefreshKey(value => value + 1)
    } catch (error) {
      showError(error)
    } finally {
      setBusyUserId('')
    }
  }

  async function changeAccountStatus(user: ManagedUser) {
    if (user.id === currentUserId) return
    const action = user.status === 'active' ? 'suspend' : user.status === 'suspended' ? 'reactivate' : null
    if (!action) return

    const reason = window.prompt(`Enter the reason for ${action === 'suspend' ? 'suspending' : 'reactivating'} this account (5–500 characters).`)
    if (reason === null) return
    if (reason.trim().length < 5 || reason.trim().length > 500) {
      showError(new Error('A reason between 5 and 500 characters is required.'))
      return
    }
    if (!window.confirm(`${action === 'suspend' ? 'Suspend' : 'Reactivate'} ${user.displayName}'s account?`)) return

    setBusyUserId(user.id)
    setOperationError('')
    setNotice('')
    try {
      await postJson(`admin/users/${encodeURIComponent(user.id)}/status`, {
        action,
        reason: reason.trim(),
      })
      showSuccess(`${user.displayName}'s account was ${action === 'suspend' ? 'suspended' : 'reactivated'}.`)
      setRefreshKey(value => value + 1)
    } catch (error) {
      showError(error)
    } finally {
      setBusyUserId('')
    }
  }

  async function reviewApplication(application: ModeratorApplication, decision: 'approve' | 'reject') {
    const note = window.prompt(`Enter a decision note for this ${decision === 'approve' ? 'approval' : 'rejection'} (5–500 characters).`)
    if (note === null) return
    if (note.trim().length < 5 || note.trim().length > 500) {
      showError(new Error('A decision note between 5 and 500 characters is required.'))
      return
    }
    if (!window.confirm(`${decision === 'approve' ? 'Approve' : 'Reject'} the moderator application from ${application.display_name}?`)) return

    setBusyApplicationId(application.id)
    setOperationError('')
    setNotice('')
    try {
      await postJson(
        `admin/moderator-applications/${encodeURIComponent(application.id)}/review`,
        { decision, note: note.trim() },
      )
      showSuccess(`Moderator application ${decision === 'approve' ? 'approved' : 'rejected'}.`)
      setRefreshKey(value => value + 1)
    } catch (error) {
      showError(error)
    } finally {
      setBusyApplicationId('')
    }
  }

  function applyUserSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setUserPage(1)
    setUserSearch(userSearchInput.trim())
  }

  function applyAuditFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (auditDraft.from && auditDraft.to && auditDraft.from > auditDraft.to) {
      setAuditError('The start date must be on or before the end date.')
      return
    }
    setAuditPage(1)
    setAuditError('')
    setAuditFilters({ ...auditDraft })
  }

  if (capabilityLoading) {
    return <section className="admin-dashboard"><p role="status">Checking administrative access…</p></section>
  }

  if (capabilityError) {
    return (
      <section className="admin-dashboard">
        <h1>Administration</h1>
        <p className="admin-alert admin-alert-error" role="alert">{capabilityError}</p>
      </section>
    )
  }

  if (!capabilities || (!capabilities.canManageUsers && !capabilities.canManageModerators)) {
    return (
      <section className="admin-dashboard">
        <h1>Administration</h1>
        <p role="alert">Your account does not have administrative capabilities.</p>
      </section>
    )
  }

  return (
    <section className="admin-dashboard">
      <header className="admin-heading">
        <div>
          <span className="eyebrow">BRIDE CITY CONNECT V2</span>
          <h1>Administration</h1>
          <p>Manage platform access, moderator applications, and administrative activity.</p>
        </div>
        <span className="dashboard-role">{capabilities.isSuperAdmin ? 'Super Administrator' : 'Administrator'}</span>
      </header>

      <nav className="admin-tabs" aria-label="Administration sections">
        {capabilities.canManageUsers && (
          <button type="button" className={tab === 'users' ? 'is-active' : ''} onClick={() => setTab('users')}>Users</button>
        )}
        {capabilities.canManageModerators && (
          <button type="button" className={tab === 'applications' ? 'is-active' : ''} onClick={() => setTab('applications')}>Moderator applications</button>
        )}
        {capabilities.canManageUsers && (
          <button type="button" className={tab === 'audit' ? 'is-active' : ''} onClick={() => setTab('audit')}>Audit history</button>
        )}
      </nav>

      {notice && <p className="admin-alert admin-alert-success" role="status">{notice}</p>}
      {operationError && <p className="admin-alert admin-alert-error" role="alert">{operationError}</p>}

      {tab === 'users' && capabilities.canManageUsers ? (
        <section className="admin-panel" aria-labelledby="admin-users-heading">
          <div className="admin-panel-heading">
            <div>
              <h2 id="admin-users-heading">Registered users</h2>
              <p>Search by name or email. Accounts are listed 50 at a time.</p>
            </div>
            <form className="admin-search" onSubmit={applyUserSearch}>
              <label className="visually-hidden" htmlFor="admin-user-search">Search users</label>
              <input id="admin-user-search" value={userSearchInput} maxLength={100} placeholder="Name or email" onChange={event => setUserSearchInput(event.target.value)} />
              <button type="submit" className="secondary-button">Search</button>
            </form>
          </div>
          {usersError && <p className="admin-alert admin-alert-error" role="alert">{usersError}</p>}
          {usersError ? null : usersLoading ? <p role="status">Loading users…</p> : users.length === 0 ? (
            <p className="admin-empty">No registered users match this search.</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table">
                <thead><tr><th>User</th><th>Status</th><th>Platform roles</th><th>Role management</th><th>Account access</th></tr></thead>
                <tbody>
                  {users.map(user => {
                    const selectedRole = selectedRoles[user.id] ?? roleOptions[0]
                    const self = user.id === currentUserId
                    return (
                      <tr key={user.id}>
                        <td><strong>{user.displayName}</strong><span className="admin-subtext">{user.email}</span><span className="admin-subtext">{user.emailVerified ? 'Email verified' : 'Email not verified'}</span></td>
                        <td><span className={`admin-status admin-status-${user.status}`}>{user.status}</span></td>
                        <td>{user.roles.length ? user.roles.map(role => <span className="admin-role-chip" key={role}>{role.replaceAll('_', ' ')}</span>) : 'Member'}</td>
                        <td>
                          {roleOptions.length > 0 ? (
                            <div className="admin-row-actions">
                              <label className="visually-hidden" htmlFor={`role-${user.id}`}>Role for {user.displayName}</label>
                              <select id={`role-${user.id}`} value={selectedRole} onChange={event => setSelectedRoles(previous => ({ ...previous, [user.id]: event.target.value as ManagedRole }))}>
                                {roleOptions.map(role => <option key={role} value={role}>{role.replaceAll('_', ' ')}</option>)}
                              </select>
                              <button type="button" className="secondary-button" disabled={self || busyUserId === user.id || (!user.roles.includes(selectedRole) && (user.status !== 'active' || !user.emailVerified))} onClick={() => void changeRole(user)}>
                                {busyUserId === user.id ? 'Please wait…' : user.roles.includes(selectedRole) ? 'Revoke role' : 'Assign role'}
                              </button>
                            </div>
                          ) : <span className="admin-subtext">No role changes permitted</span>}
                          {self && <span className="admin-subtext">Your account cannot be changed here.</span>}
                        </td>
                        <td>
                          <button type="button" className="secondary-button" disabled={self || busyUserId === user.id || (user.status !== 'active' && user.status !== 'suspended') || (user.status === 'suspended' && !user.emailVerified)} onClick={() => void changeAccountStatus(user)}>
                            {busyUserId === user.id ? 'Please wait…' : user.status === 'suspended' ? 'Reactivate' : user.status === 'active' ? 'Suspend' : 'Unavailable'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {usersPagination && <PaginationControls pagination={usersPagination} onPage={setUserPage} />}
        </section>
      ) : null}

      {tab === 'applications' && capabilities.canManageModerators ? (
        <section className="admin-panel" aria-labelledby="admin-applications-heading">
          <div className="admin-panel-heading">
            <div><h2 id="admin-applications-heading">Moderator applications</h2><p>Review applications and record a decision note.</p></div>
            <label className="admin-filter-label">Status
              <select value={applicationStatus} onChange={event => { setApplicationStatus(event.target.value); setApplicationPage(1) }}>
                {['pending', 'approved', 'rejected', 'withdrawn', 'all'].map(status => <option key={status} value={status}>{status}</option>)}
              </select>
            </label>
          </div>
          {applicationsError && <p className="admin-alert admin-alert-error" role="alert">{applicationsError}</p>}
          {applicationsError ? null : applicationsLoading ? <p role="status">Loading moderator applications…</p> : applications.length === 0 ? (
            <p className="admin-empty">No applications found for this status.</p>
          ) : (
            <div className="admin-application-list">
              {applications.map(application => (
                <article className="admin-application" key={application.id}>
                  <div className="admin-application-heading">
                    <div><h3>{application.display_name}</h3><span className="admin-subtext">{application.email}</span></div>
                    <span className={`admin-status admin-status-${application.status}`}>{application.status}</span>
                  </div>
                  <dl className="admin-application-details">
                    <dt>Organization</dt><dd>{application.organization || 'Not provided'}</dd>
                    <dt>Submitted</dt><dd>{formatDate(application.created_at)}</dd>
                    <dt>Account</dt><dd>{application.account_status}</dd>
                    <dt>Motivation</dt><dd className="admin-motivation">{application.motivation}</dd>
                    {application.decision_note && <><dt>Decision note</dt><dd>{application.decision_note}</dd></>}
                  </dl>
                  {application.status === 'pending' && (
                    <div className="admin-review-actions">
                      <button type="button" className="primary-button" disabled={busyApplicationId === application.id || application.applicant_id === currentUserId || application.account_status !== 'active'} onClick={() => void reviewApplication(application, 'approve')}>{busyApplicationId === application.id ? 'Please wait…' : 'Approve'}</button>
                      <button type="button" className="secondary-button" disabled={busyApplicationId === application.id || application.applicant_id === currentUserId} onClick={() => void reviewApplication(application, 'reject')}>Reject</button>
                      {application.applicant_id === currentUserId && <span className="admin-subtext">You cannot review your own application.</span>}
                      {application.account_status !== 'active' && <span className="admin-subtext">Only active accounts can be approved.</span>}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
          {applicationsPagination && <PaginationControls pagination={applicationsPagination} onPage={setApplicationPage} />}
        </section>
      ) : null}

      {tab === 'audit' && capabilities.canManageUsers ? (
        <section className="admin-panel" aria-labelledby="admin-audit-heading">
          <div className="admin-panel-heading">
            <div><h2 id="admin-audit-heading">Administrative audit history</h2><p>{auditScope === 'own' ? 'Showing events performed by your account.' : 'Showing administrative events permitted for your account.'}</p></div>
          </div>
          <form className="admin-audit-filters" onSubmit={applyAuditFilters}>
            <label>Action<select value={auditDraft.action} onChange={event => setAuditDraft(previous => ({ ...previous, action: event.target.value }))}><option value="">All actions</option>{auditActions.map(action => <option key={action} value={action}>{action}</option>)}</select></label>
            <label>Resource<select value={auditDraft.resourceType} onChange={event => setAuditDraft(previous => ({ ...previous, resourceType: event.target.value }))}><option value="">All resources</option><option value="user">User</option><option value="moderator_application">Moderator application</option></select></label>
            <label>From<input type="date" value={auditDraft.from} onChange={event => setAuditDraft(previous => ({ ...previous, from: event.target.value }))} /></label>
            <label>To<input type="date" value={auditDraft.to} onChange={event => setAuditDraft(previous => ({ ...previous, to: event.target.value }))} /></label>
            <button type="submit" className="primary-button">Apply filters</button>
          </form>
          {auditError && <p className="admin-alert admin-alert-error" role="alert">{auditError}</p>}
          {auditError ? null : auditLoading ? <p role="status">Loading audit history…</p> : auditEvents.length === 0 ? (
            <p className="admin-empty">No audit events match these filters.</p>
          ) : (
            <div className="admin-table-wrap">
              <table className="admin-table admin-audit-table">
                <thead><tr><th>Date</th><th>Action</th><th>Actor</th><th>Resource</th><th>Details</th></tr></thead>
                <tbody>{auditEvents.map(event => (
                  <tr key={event.id}>
                    <td>{formatDate(event.created_at)}</td>
                    <td>{event.action}</td>
                    <td>{event.actor_name || event.actor_id || 'Unknown'}</td>
                    <td>{event.resource_type}<span className="admin-subtext">{event.resource_id}</span></td>
                    <td><pre className="admin-audit-details">{JSON.stringify(event.details, null, 2) || '—'}</pre></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          {auditPagination && <PaginationControls pagination={auditPagination} onPage={setAuditPage} />}
        </section>
      ) : null}
    </section>
  )
}

function PaginationControls({ pagination, onPage }: { pagination: Pagination; onPage: (page: number) => void }) {
  return (
    <nav className="admin-pagination" aria-label="List pages">
      <button type="button" className="secondary-button" disabled={pagination.page <= 1} onClick={() => onPage(pagination.page - 1)}>Previous</button>
      <span>Page {pagination.page}</span>
      <button type="button" className="secondary-button" disabled={!pagination.hasMore} onClick={() => onPage(pagination.page + 1)}>Next</button>
    </nav>
  )
}
