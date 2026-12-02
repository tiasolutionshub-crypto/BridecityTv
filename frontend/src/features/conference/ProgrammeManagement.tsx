import { useEffect, useState, type FormEvent } from 'react';
import { apiPath } from '../../app-paths';

type Fields = {
  title: string;
  description: string;
  category: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  capacity: string;
  visibility: 'public' | 'private';
  accessPolicy: 'open_guest' | 'registration' | 'invite_only';
  admissionPolicy: 'automatic' | 'waiting_room';
};

type ProgrammeSession = {
  id: string;
  startsAt: string;
  endsAt: string;
  status: string;
  conferenceRooms: {
    id: string;
    status: string;
    openedAt: string | null;
    endedAt: string | null;
  }[];
};

type Programme = {
  id: string;
  title: string;
  description: string;
  category: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  capacity: number | null;
  visibility: 'public' | 'private';
  accessPolicy: Fields['accessPolicy'];
  admissionPolicy: Fields['admissionPolicy'];
  status: string;
  sessions: ProgrammeSession[];
};

type ProgrammeCounts = {
  total: string;
  byStatus: { status: string; count: string }[];
  schedule: {
    upcoming: string;
    inProgress: string;
    completed: string;
  };
};

export type ProgrammeOverviewState = {
  counts: ProgrammeCounts | null;
  loading: boolean;
  error: string;
};

type ProgrammePagination = {
  page: number;
  limit: number;
  totalCount: string;
  hasMore: boolean;
};

function localDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';

  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset)
    .toISOString()
    .slice(0, 16);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? 'Schedule unavailable'
    : date.toLocaleString();
}

function scheduleClassification(programme: Programme): string {
  const start = new Date(programme.startsAt).getTime();
  const end = new Date(programme.endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return 'schedule unavailable';
  }
  const now = Date.now();
  if (now < start) return 'upcoming';
  if (now > end) return 'scheduled period elapsed';
  return 'within scheduled period';
}

function formattedCount(value: string): string {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

const defaults: Fields = {
  title: '', description: '', category: '',
  startsAt: '', endsAt: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  capacity: '', visibility: 'private',
  accessPolicy: 'invite_only', admissionPolicy: 'waiting_room'
};

export function ProgrammeManagement({
  onOverviewUpdate,
  onProgrammeMutation
}: {
  onOverviewUpdate?: (overview: ProgrammeOverviewState) => void;
  onProgrammeMutation?: () => void;
} = {}) {
  const [fields, setFields] = useState<Fields>(defaults);
  const [mode, setMode] =
    useState<'create' | 'edit' | 'reschedule'>('create');
  const [id, setId] = useState('');
  const [selectedProgrammeId, setSelectedProgrammeId] = useState('');
  const [programmes, setProgrammes] = useState<Programme[]>([]);
  const [programmeCounts, setProgrammeCounts] =
    useState<ProgrammeCounts | null>(null);
  const [programmePagination, setProgrammePagination] =
    useState<ProgrammePagination | null>(null);
  const [programmesLoading, setProgrammesLoading] = useState(true);
  const [programmeError, setProgrammeError] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [scheduleFilter, setScheduleFilter] = useState('');
  const [page, setPage] = useState(1);
  const [refreshKey, setRefreshKey] = useState(0);
  const browserTimezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function change<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields(previous => ({
      ...previous,
      [key]: value,
      ...((key === 'startsAt' || key === 'endsAt')
        ? { timezone: browserTimezone }
        : {})
    }));
  }

  useEffect(() => {
    const controller = new AbortController();
    const currentOverview: ProgrammeOverviewState = {
      counts: null,
      loading: true,
      error: ''
    };
    onOverviewUpdate?.(currentOverview);
    setProgrammesLoading(true);
    setProgrammeError('');

    async function loadProgrammes() {
      try {
        const query = new URLSearchParams({
          page: String(page),
          limit: '50'
        });
        if (search) query.set('search', search);
        if (statusFilter) query.set('status', statusFilter);
        if (scheduleFilter) query.set('schedule', scheduleFilter);

        const response = await fetch(
          apiPath(`programmes/mine?${query.toString()}`),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        );
        const result = await response.json() as {
          status?: string;
          message?: string;
          programmes?: Programme[];
          counts?: ProgrammeCounts;
          pagination?: ProgrammePagination;
        };

        if (!response.ok || result.status === 'error') {
          throw new Error(
            result.message ||
            `Programme listing failed (${response.status}).`
          );
        }

        if (
          !Array.isArray(result.programmes) ||
          !result.counts ||
          typeof result.counts.total !== 'string' ||
          !Array.isArray(result.counts.byStatus) ||
          !result.counts.schedule ||
          !result.pagination ||
          typeof result.pagination.totalCount !== 'string' ||
          typeof result.pagination.hasMore !== 'boolean'
        ) {
          throw new Error('Unexpected moderator programme listing response.');
        }

        if (controller.signal.aborted) return;
        setProgrammes(result.programmes);
        setProgrammeCounts(result.counts);
        setProgrammePagination(result.pagination);
        onOverviewUpdate?.({
          counts: result.counts,
          loading: false,
          error: ''
        });
      } catch (cause) {
        if (controller.signal.aborted) return;
        const message = cause instanceof Error
          ? cause.message : 'Programme listing failed.';
        setProgrammes([]);
        setProgrammeCounts(null);
        setProgrammePagination(null);
        setProgrammeError(message);
        onOverviewUpdate?.({
          counts: null,
          loading: false,
          error: message
        });
      } finally {
        if (!controller.signal.aborted) setProgrammesLoading(false);
      }
    }

    void loadProgrammes();
    return () => controller.abort();
  }, [
    page,
    search,
    statusFilter,
    scheduleFilter,
    refreshKey,
    onOverviewUpdate
  ]);

  function startNewProgramme() {
    setMode('create');
    setId('');
    setSelectedProgrammeId('');
    setFields({ ...defaults });
    setNotice('');
    setError('');
  }

  function selectProgramme(draft: Programme) {
    if (draft.status !== 'draft') return;
    setMode('edit');
    setId(draft.id);
    setSelectedProgrammeId(draft.id);
    setNotice('');
    setError('');

    setFields({
      title: draft.title,
      description: draft.description || '',
      category: draft.category || '',
      startsAt: localDateTime(draft.startsAt),
      endsAt: localDateTime(draft.endsAt),
      timezone: draft.timezone,
      capacity: draft.capacity == null
        ? '' : String(draft.capacity),
      visibility: draft.visibility,
      accessPolicy: draft.accessPolicy,
      admissionPolicy: draft.admissionPolicy
    });
  }

  function startRescheduling(programme: Programme) {
    if (programme.status !== 'published') return;
    setMode('reschedule');
    setId(programme.id);
    setSelectedProgrammeId(programme.id);
    setNotice('');
    setError('');
    setFields({
      title: programme.title,
      description: programme.description || '',
      category: programme.category || '',
      startsAt: localDateTime(programme.startsAt),
      endsAt: localDateTime(programme.endsAt),
      timezone: programme.timezone,
      capacity: programme.capacity == null
        ? '' : String(programme.capacity),
      visibility: programme.visibility,
      accessPolicy: programme.accessPolicy,
      admissionPolicy: programme.admissionPolicy
    });
  }

  async function postProgrammeAction(
    programme: Programme,
    action: 'cancelled' | 'suspended' | 'published' | 'completed'
  ) {
    if (busy) return;

    const prompts: Record<typeof action, string> = {
      cancelled:
        `Cancel "${programme.title}"? This changes the programme status only; related session, room, and participant records will not be changed automatically.`,
      suspended:
        `Suspend "${programme.title}"? This changes the programme status only; related session, room, and participant records will not be changed automatically.`,
      published:
        `Resume "${programme.title}"? It will become published again without changing session or room state.`,
      completed:
        `Mark "${programme.title}" completed? This is allowed only after every session and conference room has ended.`
    };
    if (!window.confirm(prompts[action])) return;

    setBusy(true);
    setNotice('');
    setError('');
    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include',
        cache: 'no-store'
      });
      if (!csrfResponse.ok) throw new Error('CSRF request failed.');
      const csrf = await csrfResponse.json() as { csrfToken?: string };
      if (!csrf.csrfToken) throw new Error('CSRF token missing.');

      const response = await fetch(
        apiPath(`programmes/${encodeURIComponent(programme.id)}/lifecycle`),
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ targetStatus: action })
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : `Programme action failed (${response.status}).`
        );
      }

      setNotice(`Programme status changed to ${action}.`);
      setSelectedProgrammeId('');
      setId('');
      setMode('edit');
      setRefreshKey(value => value + 1);
      onProgrammeMutation?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Programme action failed.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function endProgrammeConference(
    programme: Programme,
    roomId: string,
    retryMediaCleanup = false
  ) {
    if (
      busy ||
      !window.confirm(
        retryMediaCleanup
          ? `Retry LiveKit participant disconnection for the ended conference "${programme.title}"?`
          : `End the active conference room for "${programme.title}"? The session and room will be marked ended; programme status will remain unchanged.`
      )
    ) return;

    setBusy(true);
    setNotice('');
    setError('');
    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include',
        cache: 'no-store'
      });
      if (!csrfResponse.ok) throw new Error('CSRF request failed.');
      const csrf = await csrfResponse.json() as { csrfToken?: string };
      if (!csrf.csrfToken) throw new Error('CSRF token missing.');

      const response = await fetch(
        apiPath(`conferences/${encodeURIComponent(roomId)}/end`),
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({})
        }
      );
      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : `Conference ending failed (${response.status}).`
        );
      }

      setNotice(
        retryMediaCleanup
          ? 'Conference media cleanup completed.'
          : 'Conference session and room ended.'
      );
      setRefreshKey(value => value + 1);
      onProgrammeMutation?.();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Conference ending failed.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function publishProgramme() {
    const selectedProgramme = programmes.find(
      programme => programme.id === selectedProgrammeId
    );
    if (
      busy ||
      mode !== 'edit' ||
      !selectedProgramme ||
      selectedProgramme.status !== 'draft' ||
      id.trim() !== selectedProgramme.id
    ) return;

    if (!window.confirm(
      'Publish this programme? Published programmes cannot be edited as drafts.'
    )) return;

    setBusy(true);
    setNotice('');
    setError('');

    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include',
        cache: 'no-store'
      });

      if (!csrfResponse.ok) {
        throw new Error('CSRF request failed.');
      }

      const csrf = await csrfResponse.json();

      if (typeof csrf.csrfToken !== 'string' || !csrf.csrfToken) {
        throw new Error('CSRF token missing.');
      }

      const response = await fetch(
        apiPath(`programmes/${encodeURIComponent(id.trim())}/publish`),
        {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'x-csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({})
        }
      );

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : `Publication failed (${response.status}).`
        );
      }

      setNotice('Programme published successfully.');
      setMode('create');
      setId('');
      setSelectedProgrammeId('');
      setFields({ ...defaults });
      setStatusFilter('');
      setPage(1);
      setRefreshKey(value => value + 1);
      onProgrammeMutation?.();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Publication failed.'
      );
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setNotice('');
    setError('');

    const start = new Date(fields.startsAt);
    const end = new Date(fields.endsAt);
    const title = fields.title.trim();

    if (title.length < 3 || title.length > 200) {
      setError('Title must contain 3–200 characters.');
      return;
    }
    if (!fields.startsAt || !fields.endsAt ||
        !Number.isFinite(start.getTime()) ||
        !Number.isFinite(end.getTime()) || end <= start) {
      setError('The end time must be after the start time.');
      return;
    }
    if (fields.description.length > 10000 ||
        fields.category.length > 100) {
      setError('Description or category is too long.');
      return;
    }
    if (fields.visibility === 'private' &&
        fields.accessPolicy !== 'invite_only') {
      setError('Private programmes must be invitation-only.');
      return;
    }

    const capacity = fields.capacity.trim()
      ? Number(fields.capacity) : null;

    if (capacity !== null &&
        (!Number.isSafeInteger(capacity) ||
         capacity < 1 || capacity > 2147483647)) {
      setError('Capacity must be a positive whole number.');
      return;
    }

    if (mode !== 'create' &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim())) {
      setError('A valid programme ID is required.');
      return;
    }

    if (mode === 'edit' && (
      !selectedProgrammeId ||
      id !== selectedProgrammeId ||
      !programmes.some(programme =>
        programme.id === selectedProgrammeId &&
        programme.status === 'draft'
      )
    )) {
      setError('Select an owned draft programme before editing.');
      return;
    }

    if (mode === 'reschedule' && (
      !selectedProgramme ||
      id !== selectedProgramme.id ||
      selectedProgramme.status !== 'published'
    )) {
      setError('Select an owned published programme before rescheduling.');
      return;
    }

    if (
      mode === 'reschedule' &&
      !window.confirm(
        'Update this published programme and its scheduled session? This is available only while its room remains closed.'
      )
    ) return;

    const payload = {
      title,
      description: fields.description,
      category: fields.category.trim() || null,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      timezone: fields.timezone,
      capacity,
      visibility: fields.visibility,
      accessPolicy: fields.accessPolicy,
      admissionPolicy: fields.admissionPolicy
    };

    setBusy(true);
    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include', cache: 'no-store'
      });
      if (!csrfResponse.ok) throw new Error('CSRF request failed.');

      const csrf = await csrfResponse.json();
      if (typeof csrf.csrfToken !== 'string' || !csrf.csrfToken) {
        throw new Error('CSRF token missing.');
      }

      const endpoint = mode === 'create'
        ? 'programmes'
        : mode === 'reschedule'
          ? `programmes/${encodeURIComponent(id.trim())}/schedule`
          : `programmes/${encodeURIComponent(id.trim())}`;
      const requestBody = mode === 'reschedule'
        ? {
            startsAt: start.toISOString(),
            endsAt: end.toISOString(),
            timezone: fields.timezone
          }
        : payload;

      const response = await fetch(apiPath(endpoint), {
        method: mode === 'create' ? 'POST' : 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrf.csrfToken
        },
        body: JSON.stringify(requestBody)
      });

      const result = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : `Request failed (${response.status}).`
        );
      }

      if (mode === 'create' && typeof result?.programme?.id === 'string') {
        setId(result.programme.id);
      }

      setNotice(
        mode === 'create'
          ? `Draft created: ${result?.programme?.id ?? 'success'}`
          : mode === 'reschedule'
            ? 'Programme schedule updated successfully.'
            : 'Draft updated successfully.'
      );
      if (mode === 'reschedule') {
        setMode('edit');
        setSelectedProgrammeId('');
        setId('');
      }
      setRefreshKey(value => value + 1);
      onProgrammeMutation?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  function applyProgrammeSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  const selectedProgramme = programmes.find(
    programme => programme.id === selectedProgrammeId
  );
  const canEditSelectedDraft =
    mode === 'edit' &&
    selectedProgramme?.status === 'draft' &&
    id === selectedProgramme.id;
  const canRescheduleSelected =
    mode === 'reschedule' &&
    selectedProgramme?.status === 'published' &&
    id === selectedProgramme.id;
  const showProgrammeForm =
    mode === 'create' ||
    canEditSelectedDraft ||
    canRescheduleSelected;

  function canReschedule(programme: Programme): boolean {
    return programme.status === 'published' &&
      programme.sessions.length === 1 &&
      programme.sessions.every(session =>
        session.status === 'scheduled' &&
        session.conferenceRooms.length > 0 &&
        session.conferenceRooms.every(room => room.status === 'closed')
      );
  }

  function canComplete(programme: Programme): boolean {
    return programme.status === 'published' &&
      programme.sessions.length > 0 &&
      programme.sessions.every(session =>
        session.status === 'ended' &&
        session.conferenceRooms.length > 0 &&
        session.conferenceRooms.every(room => room.status === 'ended')
      );
  }

  return (
    <section className="studio-information">
      <h2>Programme Management</h2>
      <p>Manage draft programmes, schedules, invitations, and programme lifecycle.</p>

      <div className="programme-management-actions">
        <button type="button" onClick={startNewProgramme} disabled={busy}>
          Create Programme
        </button>
        <button type="button" onClick={() => setMode('edit')} disabled={busy}>
          My Programmes
        </button>
      </div>
      {notice && <p className="programme-action-notice" role="status">{notice}</p>}
      {error && <p className="programme-action-error" role="alert">{error}</p>}

      {mode === 'edit' && (
        <div className="programme-list-panel">
          <div className="programme-list-heading">
            <div>
              <h3>My Programmes</h3>
              <p>Stored programme status and date-based schedule classification are shown separately.</p>
            </div>
            <button type="button" disabled={programmesLoading}
              onClick={() => setRefreshKey(value => value + 1)}>
              {programmesLoading ? 'Loading…' : 'Refresh programmes'}
            </button>
          </div>

          {programmeCounts && (
            <div className="programme-counts" aria-label="Owned programme counts">
              <span><strong>{formattedCount(programmeCounts.total)}</strong> total owned</span>
              {programmeCounts.byStatus.map(item => (
                <span key={item.status}>
                  <strong>{formattedCount(item.count)}</strong> {item.status}
                </span>
              ))}
            </div>
          )}

          <form className="programme-list-filters" onSubmit={applyProgrammeSearch}>
            <label>
              Search
              <input
                type="search"
                maxLength={100}
                value={searchInput}
                onChange={event => setSearchInput(event.target.value)}
                placeholder="Title, description, or category"
              />
            </label>
            <label>
              Stored status
              <select value={statusFilter} onChange={event => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}>
                <option value="">All statuses</option>
                {['draft', 'published', 'completed', 'cancelled', 'suspended'].map(status => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>
            <label>
              Date-derived schedule
              <select value={scheduleFilter} onChange={event => {
                setScheduleFilter(event.target.value);
                setPage(1);
              }}>
                <option value="">All schedule periods</option>
                <option value="upcoming">Upcoming</option>
                <option value="in-progress">Within scheduled period</option>
                <option value="completed">Scheduled period elapsed</option>
              </select>
            </label>
            <button type="submit">Search</button>
          </form>

          <p className="programme-status-help">
            Status filters use values stored on programmes. Schedule filters compare programme start and end times with the current time; they do not change stored status or conference session state.
          </p>

          {programmeError && <p role="alert">{programmeError}</p>}
          {programmesLoading ? (
            <p role="status">Loading your programmes…</p>
          ) : programmeError ? null : programmes.length === 0 ? (
            <p className="programme-list-empty">
              {programmeCounts?.total === '0'
                ? 'You have not created any programmes yet.'
                : 'No programmes match the current search and filters.'}
            </p>
          ) : (
            <ul className="programme-records">
              {programmes.map(programme => (
                <li key={programme.id}>
                  <div className="programme-record-main">
                    <strong>{programme.title}</strong>
                    <span className="programme-record-label">Stored status: {programme.status}</span>
                    <span className="programme-record-label">Schedule: {scheduleClassification(programme)}</span>
                    {programme.sessions.map(session => (
                        <span className="programme-record-label" key={session.id}>
                          Session status: {session.status} · {formatDate(session.startsAt)}
                          {' – '}{formatDate(session.endsAt)}
                        </span>
                    ))}
                      {programme.sessions.flatMap(session =>
                        session.conferenceRooms.map(room => (
                          <span className="programme-record-label" key={room.id}>
                            Conference room status: {room.status}
                            {room.openedAt
                              ? ` · Opened ${formatDate(room.openedAt)}`
                              : ''}
                            {room.endedAt
                              ? ` · Ended ${formatDate(room.endedAt)}`
                              : ''}
                          </span>
                        ))
                      )}
                    <span>{formatDate(programme.startsAt)} – {formatDate(programme.endsAt)} · {programme.timezone}</span>
                  </div>
                    <div className="programme-record-actions">
                      {programme.status === 'draft' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => selectProgramme(programme)}
                          >
                            Edit draft
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void postProgrammeAction(programme, 'cancelled')}
                          >
                            Cancel draft
                          </button>
                        </>
                      )}
                      {programme.status === 'published' && (
                        <>
                          {canReschedule(programme) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => startRescheduling(programme)}
                            >
                              Reschedule
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void postProgrammeAction(programme, 'suspended')}
                          >
                            Suspend
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void postProgrammeAction(programme, 'cancelled')}
                          >
                            Cancel programme
                          </button>
                          {canComplete(programme) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void postProgrammeAction(programme, 'completed')}
                            >
                              Mark completed
                            </button>
                          )}
                        </>
                      )}
                      {programme.status === 'suspended' && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void postProgrammeAction(programme, 'published')}
                          >
                            Resume programme
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void postProgrammeAction(programme, 'cancelled')}
                          >
                            Cancel programme
                          </button>
                        </>
                      )}
                      {programme.sessions.flatMap(session =>
                        session.conferenceRooms
                          .filter(room =>
                            (room.status === 'open' &&
                              ['live', 'interrupted'].includes(session.status)) ||
                            (room.status === 'ended' &&
                              session.status === 'ended')
                          )
                          .map(room => (
                            <button
                              type="button"
                              key={`end-${room.id}`}
                              disabled={busy}
                              onClick={() =>
                                void endProgrammeConference(
                                  programme,
                                  room.id,
                                  room.status === 'ended'
                                )
                              }
                            >
                              {room.status === 'ended'
                                ? 'Retry media cleanup'
                                : 'End conference'}
                            </button>
                          ))
                      )}
                      {programme.status === 'completed' && (
                        <span className="programme-record-readonly">
                          Completed programmes are terminal.
                        </span>
                      )}
                      {programme.status === 'cancelled' &&
                        !programme.sessions.some(session =>
                          session.conferenceRooms.some(room => room.status === 'open')
                        ) && (
                          <span className="programme-record-readonly">
                            Cancelled programmes are terminal.
                          </span>
                        )}
                    </div>
                </li>
              ))}
            </ul>
          )}

          {programmePagination && !programmeError && (
            <div className="programme-pagination">
              <span>
                Page {programmePagination.page}; {programmes.length} shown of {formattedCount(programmePagination.totalCount)} matching programmes
              </span>
              <div>
                <button type="button" disabled={programmesLoading || page <= 1}
                  onClick={() => setPage(current => current - 1)}>
                  Previous
                </button>
                <button type="button" disabled={programmesLoading || !programmePagination.hasMore}
                  onClick={() => setPage(current => current + 1)}>
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showProgrammeForm && (
        <p>
          Date/time fields use your browser timezone ({browserTimezone}).
          The stored programme timezone is retained unless a date field changes.
        </p>
      )}

      {canEditSelectedDraft && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void publishProgramme()}
        >
          {busy ? 'Processing...' : 'Publish Programme'}
        </button>
      )}

      {showProgrammeForm && (
      <form onSubmit={save} style={{ display: 'grid', gap: 12, maxWidth: 680 }}>
        {mode !== 'create' && (
          <label>Programme ID
            <input required readOnly value={id} />
          </label>
        )}

        <label>Title
          <input required minLength={3} maxLength={200}
            readOnly={mode === 'reschedule'}
            value={fields.title}
            onChange={e => change('title', e.target.value)} />
        </label>

        <label>Description
          <textarea maxLength={10000} disabled={mode === 'reschedule'} value={fields.description}
            onChange={e => change('description', e.target.value)} />
        </label>

        <label>Category
          <input maxLength={100} readOnly={mode === 'reschedule'} value={fields.category}
            onChange={e => change('category', e.target.value)} />
        </label>

        <label>{mode === 'reschedule' ? 'New start' : 'Start'}
          <input type="datetime-local" required value={fields.startsAt}
            onChange={e => change('startsAt', e.target.value)} />
        </label>

        <label>{mode === 'reschedule' ? 'New end' : 'End'}
          <input type="datetime-local" required value={fields.endsAt}
            onChange={e => change('endsAt', e.target.value)} />
        </label>

        <label>Programme time zone
          <input readOnly value={fields.timezone} />
        </label>

        <label>Capacity (optional)
          <input type="number" min={1} max={2147483647}
            disabled={mode === 'reschedule'}
            value={fields.capacity}
            onChange={e => change('capacity', e.target.value)} />
        </label>

        <label>Visibility
          <select value={fields.visibility}
            disabled={mode === 'reschedule'}
            onChange={e => {
              const visibility = e.target.value as Fields['visibility'];
              setFields(previous => ({
                ...previous, visibility,
                accessPolicy: visibility === 'private'
                  ? 'invite_only' : previous.accessPolicy
              }));
            }}>
            <option value="private">Private</option>
            <option value="public">Public</option>
          </select>
        </label>

        <label>Access Policy
          <select value={fields.accessPolicy}
            disabled={mode === 'reschedule'}
            onChange={e => change('accessPolicy',
              e.target.value as Fields['accessPolicy'])}>
            <option value="invite_only">Invitation Only</option>
            {fields.visibility === 'public' && (
              <>
                <option value="registration">Registration</option>
                <option value="open_guest">Open Guest</option>
              </>
            )}
          </select>
        </label>

        <label>Admission Policy
          <select value={fields.admissionPolicy}
            disabled={mode === 'reschedule'}
            onChange={e => change('admissionPolicy',
              e.target.value as Fields['admissionPolicy'])}>
            <option value="waiting_room">Waiting Room</option>
            <option value="automatic">Automatic</option>
          </select>
        </label>

        <button type="submit" disabled={busy}>
          {busy ? 'Saving...' :
            mode === 'create'
              ? 'Create Draft'
              : mode === 'reschedule'
                ? 'Save Schedule'
                : 'Save Changes'}
        </button>
      </form>
      )}
    </section>
  );
}
