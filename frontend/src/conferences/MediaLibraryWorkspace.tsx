import { useEffect, useState, type FormEvent } from 'react'
import { apiPath } from '../app-paths'
import './MediaLibraryWorkspace.css'

type MediaAsset = {
  id: string
  mediaKind: 'audio' | 'video'
  title: string
  category?: string
  contentType: string
  byteSize: string
  durationSeconds: number | null
  uploadStatus: string
  approvalStatus: string
  createdAt: string
}

type PlaylistItem = {
  id: string
  title: string
  mediaKind: 'audio' | 'video'
  durationSeconds: number | null
  position: number
}

type Playlist = {
  id: string
  title: string
  status: string
  items: PlaylistItem[]
}

type MediaSchedule = {
  id: string
  mediaAssetId: string
  mediaTitle: string
  startsAt: string
  endsAt: string | null
  timezone: string
  status: string
}

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(Number(seconds))) return 'Duration unavailable'
  const total = Math.floor(Number(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const remaining = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(remaining).padStart(2, '0')}`
    : `${minutes}:${String(remaining).padStart(2, '0')}`
}

function formatBytes(bytes: string) {
  const value = Number(bytes)
  if (!Number.isFinite(value) || value < 0) return 'File size unavailable'
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let size = value
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${size.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`
}

async function csrfToken() {
  const response = await fetch(apiPath('auth/csrf-token'), {
    credentials: 'include',
    cache: 'no-store'
  })
  if (!response.ok) throw new Error('A security token could not be obtained.')
  const result = await response.json() as { csrfToken?: string }
  if (!result.csrfToken) throw new Error('A security token could not be obtained.')
  return result.csrfToken
}

export default function MediaLibraryWorkspace() {
  const [assets, setAssets] = useState<MediaAsset[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [schedules, setSchedules] = useState<MediaSchedule[]>([])
  const [canApprove, setCanApprove] = useState(false)
  const [status, setStatus] = useState('Checking Media Library access...')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState('')
  const [playlistTitle, setPlaylistTitle] = useState('')
  const [playlistAssetIds, setPlaylistAssetIds] = useState<string[]>([])
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null)

  async function refresh(nextSearch = search, nextKind = kind) {
    try {
      const query = new URLSearchParams()
      if (nextSearch.trim()) query.set('search', nextSearch.trim())
      if (nextKind) query.set('kind', nextKind)
      const response = await fetch(
        `${apiPath('media-library')}${query.size ? `?${query.toString()}` : ''}`,
        { credentials: 'include', cache: 'no-store' }
      )
      if (!response.ok) {
        setStatus(
          response.status === 503
            ? 'Media Library is pending database activation.'
            : 'Media Library access is unavailable.'
        )
        setAssets([])
        setPlaylists([])
        setSchedules([])
        return
      }
      const result = await response.json() as {
        assets?: MediaAsset[]
        canApprove?: boolean
      }
      setAssets(Array.isArray(result.assets) ? result.assets : [])
      setCanApprove(result.canApprove === true)
      const [playlistResponse, scheduleResponse] = await Promise.all([
        fetch(apiPath('media-library/playlists'), {
          credentials: 'include',
          cache: 'no-store'
        }),
        fetch(apiPath('media-library/schedules'), {
          credentials: 'include',
          cache: 'no-store'
        })
      ])
      if (playlistResponse.ok) {
        const playlistResult = await playlistResponse.json() as { playlists?: Playlist[] }
        setPlaylists(Array.isArray(playlistResult.playlists) ? playlistResult.playlists : [])
      }
      if (scheduleResponse.ok) {
        const scheduleResult = await scheduleResponse.json() as { schedules?: MediaSchedule[] }
        setSchedules(Array.isArray(scheduleResult.schedules) ? scheduleResult.schedules : [])
      }
      setStatus(current => current === 'Checking Media Library access...' ? '' : current)
    } catch {
      setStatus('Media Library is temporarily unavailable.')
    }
  }

  useEffect(() => {
    void refresh('', '')
  }, [])

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const file = data.get('file')
    if (!(file instanceof File) || file.size === 0) {
      setStatus('Select a non-empty audio or video file.')
      return
    }
    setBusy(true)
    setProgress(0)
    setStatus('Uploading media...')
    try {
      const csrf = await csrfToken()
      await new Promise<void>((resolve, reject) => {
        const request = new XMLHttpRequest()
        request.open('POST', apiPath('media-library'))
        request.withCredentials = true
        request.setRequestHeader('csrf-token', csrf)
        request.upload.onprogress = event => {
          if (event.lengthComputable) {
            setProgress(Math.round((event.loaded / event.total) * 100))
          }
        }
        request.upload.onload = () => setStatus('Upload received. Validating media and creating preview...')
        request.onerror = () => reject(new Error('Media upload connection failed.'))
        request.onload = () => {
          let result: { message?: string } = {}
          try {
            result = JSON.parse(request.responseText) as { message?: string }
          } catch {
            reject(new Error('The server returned an invalid upload response.'))
            return
          }
          if (request.status < 200 || request.status >= 300) {
            reject(new Error(result.message || 'Media upload failed.'))
            return
          }
          resolve()
        }
        request.send(data)
      })
      form.reset()
      setStatus('Media processed and added to your library.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Media upload failed.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  async function changeApproval(asset: MediaAsset, approvalStatus: 'approved' | 'rejected') {
    setBusy(true)
    try {
      const csrf = await csrfToken()
      const response = await fetch(apiPath(`media-library/${encodeURIComponent(asset.id)}/approval`), {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'csrf-token': csrf },
        body: JSON.stringify({ approvalStatus })
      })
      const result = await response.json() as { message?: string }
      if (!response.ok) throw new Error(result.message || 'Approval update failed.')
      setStatus(`Media ${approvalStatus}.`)
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Approval update failed.')
    } finally {
      setBusy(false)
    }
  }

  async function requestApproval(asset: MediaAsset) {
    setBusy(true)
    try {
      const csrf = await csrfToken()
      const response = await fetch(apiPath(`media-library/${encodeURIComponent(asset.id)}/approval-request`), {
        method: 'POST',
        credentials: 'include',
        headers: { 'csrf-token': csrf }
      })
      const result = await response.json() as { message?: string }
      if (!response.ok) throw new Error(result.message || 'Approval request failed.')
      setStatus('Media submitted for review.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Approval request failed.')
    } finally {
      setBusy(false)
    }
  }

  async function deleteAsset(asset: MediaAsset) {
    if (!window.confirm(`Remove "${asset.title}" from the protected Media Library?`)) return
    setBusy(true)
    try {
      const csrf = await csrfToken()
      const response = await fetch(apiPath(`media-library/${encodeURIComponent(asset.id)}`), {
        method: 'DELETE',
        credentials: 'include',
        headers: { 'csrf-token': csrf }
      })
      const result = await response.json() as { message?: string }
      if (!response.ok) throw new Error(result.message || 'Media deletion failed.')
      setStatus('Media removed from the library.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Media deletion failed.')
    } finally {
      setBusy(false)
    }
  }

  function togglePlaylistAsset(assetId: string) {
    setPlaylistAssetIds(current => current.includes(assetId)
      ? current.filter(id => id !== assetId)
      : [...current, assetId])
  }

  function movePlaylistAsset(index: number, direction: -1 | 1) {
    setPlaylistAssetIds(current => {
      const nextIndex = index + direction
      if (nextIndex < 0 || nextIndex >= current.length) return current
      const next = [...current]
      ;[next[index], next[nextIndex]] = [next[nextIndex], next[index]]
      return next
    })
  }

  function editPlaylist(playlist: Playlist) {
    setEditingPlaylistId(playlist.id)
    setPlaylistTitle(playlist.title)
    setPlaylistAssetIds(playlist.items.map(item => item.id))
  }

  async function savePlaylist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!playlistTitle.trim() || playlistAssetIds.length === 0) {
      setStatus('Playlists need a title and at least one approved asset.')
      return
    }
    setBusy(true)
    try {
      const csrf = await csrfToken()
      const endpoint = editingPlaylistId
        ? `media-library/playlists/${encodeURIComponent(editingPlaylistId)}`
        : 'media-library/playlists'
      const response = await fetch(apiPath(endpoint), {
        method: editingPlaylistId ? 'PUT' : 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'csrf-token': csrf },
        body: JSON.stringify({ title: playlistTitle, assetIds: playlistAssetIds })
      })
      const result = await response.json() as { message?: string }
      if (!response.ok) throw new Error(result.message || 'Playlist save failed.')
      setPlaylistTitle('')
      setPlaylistAssetIds([])
      setEditingPlaylistId(null)
      setStatus('Playlist saved as a draft.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Playlist save failed.')
    } finally {
      setBusy(false)
    }
  }

  async function scheduleMedia(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const mediaAssetId = String(data.get('mediaAssetId') || '')
    const startsAt = String(data.get('startsAt') || '')
    const endsAt = String(data.get('endsAt') || '')
    if (!mediaAssetId || !startsAt) {
      setStatus('Choose approved media and a start time.')
      return
    }
    setBusy(true)
    try {
      const csrf = await csrfToken()
      const response = await fetch(apiPath('media-library/schedules'), {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'csrf-token': csrf },
        body: JSON.stringify({
          mediaAssetId,
          startsAt: new Date(startsAt).toISOString(),
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Africa/Lagos'
        })
      })
      const result = await response.json() as { message?: string }
      if (!response.ok) throw new Error(result.message || 'Schedule request failed.')
      form.reset()
      setStatus('Schedule saved as a draft; it is not approved or on air.')
      await refresh()
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Schedule request failed.')
    } finally {
      setBusy(false)
    }
  }

  const approvedAssets = assets.filter(asset =>
    asset.uploadStatus === 'ready' && asset.approvalStatus === 'approved'
  )

  return (
    <section className="bcc-media-library" id="media-library" aria-labelledby="media-library-title">
      <header>
        <div>
          <span>PRODUCTION</span>
          <h2 id="media-library-title">Media Library</h2>
        </div>
      </header>
      <form onSubmit={upload}>
        <label>
          Title
          <input name="title" maxLength={200} required />
        </label>
        <label>
          Category
          <input name="category" maxLength={100} />
        </label>
        <label>
          Audio or video (max 512 MiB)
          <input
            name="file"
            type="file"
            accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,video/mp4,video/webm,video/quicktime"
            disabled={busy}
          />
        </label>
        <button type="submit" disabled={busy}>
          {busy ? 'Processing media...' : 'Upload protected media'}
        </button>
      </form>
      {progress !== null && (
        <div className="bcc-media-progress">
          <progress value={progress} max="100" aria-label="Media upload progress" />
          <span>{progress}% uploaded</span>
        </div>
      )}
      <form
        className="bcc-media-search"
        onSubmit={event => {
          event.preventDefault()
          void refresh(search, kind)
        }}
      >
        <label>
          Search title or category
          <input value={search} onChange={event => setSearch(event.target.value)} />
        </label>
        <label>
          Type
          <select value={kind} onChange={event => {
            setKind(event.target.value)
            void refresh(search, event.target.value)
          }}>
            <option value="">All media</option>
            <option value="audio">Audio</option>
            <option value="video">Video</option>
          </select>
        </label>
        <button type="submit">Search</button>
      </form>
      <div className="bcc-media-assets" role="list">
        {assets.map(asset => (
          <article role="listitem" key={asset.id}>
            {asset.mediaKind === 'video' && (
              <img
                className="bcc-media-thumbnail"
                src={apiPath(`media-library/${encodeURIComponent(asset.id)}/thumbnail`)}
                alt=""
                loading="lazy"
              />
            )}
            <strong>{asset.title}</strong>
            <span>{asset.mediaKind} - {asset.uploadStatus} - {asset.approvalStatus}</span>
            <span>{asset.contentType} · {formatBytes(asset.byteSize)} · {formatDuration(asset.durationSeconds)}</span>
            <a href={apiPath(`media-library/${encodeURIComponent(asset.id)}/file`)} target="_blank" rel="noreferrer">
              Open protected original
            </a>
            {asset.uploadStatus === 'ready' && (
              asset.mediaKind === 'video'
                ? <video controls preload="metadata" src={apiPath(`media-library/${encodeURIComponent(asset.id)}/preview`)} />
                : <audio controls preload="metadata" src={apiPath(`media-library/${encodeURIComponent(asset.id)}/preview`)} />
            )}
            {asset.uploadStatus === 'ready' &&
              (asset.approvalStatus === 'draft' || asset.approvalStatus === 'rejected') && (
                <button type="button" disabled={busy} onClick={() => void requestApproval(asset)}>
                  Request approval
                </button>
              )}
            {canApprove && asset.approvalStatus === 'pending' && (
              <div className="bcc-media-actions">
                <button type="button" disabled={busy} onClick={() => void changeApproval(asset, 'approved')}>
                  Approve
                </button>
                <button type="button" disabled={busy} onClick={() => void changeApproval(asset, 'rejected')}>
                  Reject
                </button>
              </div>
            )}
            <button type="button" disabled={busy} onClick={() => void deleteAsset(asset)}>
              Delete protected media
            </button>
          </article>
        ))}
      </div>

      <section className="bcc-media-workflow" aria-labelledby="bcc-playlists-title">
        <h3 id="bcc-playlists-title">Playlists</h3>
        <form onSubmit={savePlaylist}>
          <label>
            Playlist title
            <input
              value={playlistTitle}
              maxLength={200}
              onChange={event => setPlaylistTitle(event.target.value)}
              required
            />
          </label>
          <fieldset>
            <legend>Choose approved media in playlist order</legend>
            {approvedAssets.map(asset => (
              <label key={asset.id}>
                <input
                  type="checkbox"
                  checked={playlistAssetIds.includes(asset.id)}
                  onChange={() => togglePlaylistAsset(asset.id)}
                />
                {asset.title} ({formatDuration(asset.durationSeconds)})
              </label>
            ))}
          </fieldset>
          <ol>
            {playlistAssetIds.map((assetId, index) => {
              const asset = assets.find(item => item.id === assetId)
              return (
                <li key={assetId}>
                  {asset?.title || 'Asset no longer in current search'}
                  <button type="button" disabled={index === 0} onClick={() => movePlaylistAsset(index, -1)}>Move up</button>
                  <button type="button" disabled={index === playlistAssetIds.length - 1} onClick={() => movePlaylistAsset(index, 1)}>Move down</button>
                </li>
              )
            })}
          </ol>
          <button type="submit" disabled={busy || playlistAssetIds.length === 0}>
            {editingPlaylistId ? 'Save playlist changes' : 'Create playlist draft'}
          </button>
          {editingPlaylistId && (
            <button type="button" onClick={() => {
              setEditingPlaylistId(null)
              setPlaylistTitle('')
              setPlaylistAssetIds([])
            }}>
              Cancel editing
            </button>
          )}
        </form>
        <div className="bcc-media-saved-workflows">
          {playlists.map(playlist => (
            <article key={playlist.id}>
              <strong>{playlist.title} · {playlist.status}</strong>
              <span>{playlist.items.map(item => item.title).join(' → ')}</span>
              <button type="button" disabled={busy} onClick={() => editPlaylist(playlist)}>
                Edit and arrange
              </button>
            </article>
          ))}
        </div>
      </section>

      <section className="bcc-media-workflow" aria-labelledby="bcc-schedules-title">
        <h3 id="bcc-schedules-title">Television schedule requests</h3>
        <form onSubmit={scheduleMedia}>
          <label>
            Approved media
            <select name="mediaAssetId" required defaultValue="">
              <option value="" disabled>Select an asset</option>
              {approvedAssets.map(asset => (
                <option key={asset.id} value={asset.id}>{asset.title}</option>
              ))}
            </select>
          </label>
          <label>
            Starts at
            <input name="startsAt" type="datetime-local" required />
          </label>
          <label>
            Ends at (optional)
            <input name="endsAt" type="datetime-local" />
          </label>
          <button type="submit" disabled={busy || approvedAssets.length === 0}>
            Save schedule draft
          </button>
        </form>
        <div className="bcc-media-saved-workflows">
          {schedules.map(schedule => (
            <article key={schedule.id}>
              <strong>{schedule.mediaTitle || 'Scheduled media'} · {schedule.status}</strong>
              <span>{new Date(schedule.startsAt).toLocaleString()} ({schedule.timezone})</span>
            </article>
          ))}
        </div>
        <p>Draft schedules are not approved and do not start television transmission.</p>
      </section>
      <p role="status">{status}</p>
    </section>
  )
}
