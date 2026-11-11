import { useState, type FormEvent } from 'react';
import { apiPath } from '../app-paths';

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

type Draft = {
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
};

function localDateTime(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';

  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset)
    .toISOString()
    .slice(0, 16);
}

const defaults: Fields = {
  title: '', description: '', category: '',
  startsAt: '', endsAt: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
  capacity: '', visibility: 'private',
  accessPolicy: 'invite_only', admissionPolicy: 'waiting_room'
};

export function ProgrammeManagement() {
  const [fields, setFields] = useState<Fields>(defaults);
  const [mode, setMode] = useState<'create' | 'edit'>('create');
  const [id, setId] = useState('');
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(false);
  const [draftsLoaded, setDraftsLoaded] = useState(false);
  const browserTimezone =
    Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function change<K extends keyof Fields>(key: K, value: Fields[K]) {
    setFields(previous => ({ ...previous, [key]: value }));
  }

  async function loadDrafts() {
    if (draftsLoading) return;

    setDraftsLoading(true);
    setDraftsLoaded(false);
    setError('');

    try {
      const response = await fetch(apiPath('programmes/my-drafts'), {
        credentials: 'include',
        cache: 'no-store'
      });

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          typeof result?.message === 'string'
            ? result.message
            : `Draft request failed (${response.status}).`
        );
      }

      if (!Array.isArray(result?.programmes)) {
        throw new Error('Unexpected draft listing response.');
      }

      setDrafts(result.programmes as Draft[]);
      setDraftsLoaded(true);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Draft loading failed.'
      );
    } finally {
      setDraftsLoading(false);
    }
  }

  function selectDraft(draft: Draft) {
    setMode('edit');
    setId(draft.id);
    setNotice('');
    setError('');

    setFields({
      title: draft.title,
      description: draft.description || '',
      category: draft.category || '',
      startsAt: localDateTime(draft.startsAt),
      endsAt: localDateTime(draft.endsAt),
      timezone: browserTimezone,
      capacity: draft.capacity == null
        ? '' : String(draft.capacity),
      visibility: draft.visibility,
      accessPolicy: draft.accessPolicy,
      admissionPolicy: draft.admissionPolicy
    });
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

    if (mode === 'edit' &&
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id.trim())) {
      setError('A valid programme ID is required.');
      return;
    }

    const payload = {
      title,
      description: fields.description,
      category: fields.category.trim() || null,
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      timezone: browserTimezone,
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
        : `programmes/${encodeURIComponent(id.trim())}`;

      const response = await fetch(apiPath(endpoint), {
        method: mode === 'create' ? 'POST' : 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'x-csrf-token': csrf.csrfToken
        },
        body: JSON.stringify(payload)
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

      setNotice(mode === 'create'
        ? `Draft created: ${result?.programme?.id ?? 'success'}`
        : 'Draft updated successfully.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Request failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="studio-information">
      <h2>Programme Management</h2>
      <p>Approved moderators can create and edit draft programmes.</p>

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <button type="button" onClick={() => setMode('create')}>
          Create Programme
        </button>
        <button type="button" onClick={() => {
          setMode('edit');
          void loadDrafts();
        }}>
          My Draft Programmes
        </button>
      </div>

      {mode === 'edit' && (
        <div>
          <h3>My Draft Programmes</h3>
          <button type="button" disabled={draftsLoading}
            onClick={() => void loadDrafts()}>
            {draftsLoading ? 'Loading...' : 'Refresh Drafts'}
          </button>

          {draftsLoaded && drafts.length === 0 && (
            <p>No draft programmes found.</p>
          )}

          {drafts.length > 0 && (
            <ul>
              {drafts.map(draft => (
                <li key={draft.id}>
                  <button type="button"
                    onClick={() => selectDraft(draft)}>
                    {draft.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p>
        Scheduling times use your browser timezone:
        {' '}{browserTimezone}.
      </p>

      <form onSubmit={save} style={{ display: 'grid', gap: 12, maxWidth: 680 }}>
        {mode === 'edit' && (
          <label>Programme ID
            <input required value={id}
              onChange={e => setId(e.target.value)} />
          </label>
        )}

        <label>Title
          <input required minLength={3} maxLength={200}
            value={fields.title}
            onChange={e => change('title', e.target.value)} />
        </label>

        <label>Description
          <textarea maxLength={10000} value={fields.description}
            onChange={e => change('description', e.target.value)} />
        </label>

        <label>Category
          <input maxLength={100} value={fields.category}
            onChange={e => change('category', e.target.value)} />
        </label>

        <label>Start
          <input type="datetime-local" required value={fields.startsAt}
            onChange={e => change('startsAt', e.target.value)} />
        </label>

        <label>End
          <input type="datetime-local" required value={fields.endsAt}
            onChange={e => change('endsAt', e.target.value)} />
        </label>

        <label>Time Zone
          <input readOnly value={browserTimezone} />
        </label>

        <label>Capacity (optional)
          <input type="number" min={1} max={2147483647}
            value={fields.capacity}
            onChange={e => change('capacity', e.target.value)} />
        </label>

        <label>Visibility
          <select value={fields.visibility}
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
            onChange={e => change('admissionPolicy',
              e.target.value as Fields['admissionPolicy'])}>
            <option value="waiting_room">Waiting Room</option>
            <option value="automatic">Automatic</option>
          </select>
        </label>

        <button type="submit" disabled={busy}>
          {busy ? 'Saving...' :
            mode === 'create' ? 'Create Draft' : 'Save Changes'}
        </button>

        {notice && <p role="status">{notice}</p>}
        {error && <p role="alert">{error}</p>}
      </form>
    </section>
  );
}
