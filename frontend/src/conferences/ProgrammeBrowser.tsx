import { useEffect, useState } from 'react'
import { apiPath } from '../app-paths'

type Programme = Record<string, unknown>

export default function ProgrammeBrowser() {
  const [programmes, setProgrammes] = useState<Programme[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(apiPath('programmes'), {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal
        })

        if (!response.ok) {
          throw new Error(`Programme request failed: HTTP ${response.status}`)
        }

        const body: unknown = await response.json()

        const data = Array.isArray(body)
          ? body
          : body && typeof body === 'object'
            ? (body as Record<string, unknown>).programmes
            : null

        if (!Array.isArray(data)) {
          throw new Error('Unexpected programme response format.')
        }

        if (!controller.signal.aborted) {
          setProgrammes(data.filter(
            (item): item is Programme =>
              item !== null &&
              typeof item === 'object' &&
              !Array.isArray(item)
          ))
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof Error ? cause.message : 'Request failed.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    void load()
    return () => controller.abort()
  }, [])

  return (
    <section aria-label="Available programmes">
      <h3>Available Programmes</h3>

      {loading && <p>Loading programmes...</p>}
      {error && <p role="alert">{error}</p>}

      {!loading && !error && programmes.length === 0 && (
        <p>No programmes available.</p>
      )}

      {!loading && !error && programmes.length > 0 && (
        <ul>
          {programmes.map((programme, index) => (
            <li key={String(programme.id ?? index)}>
              <strong>{String(programme.title ?? programme.name ?? 'Untitled')}</strong>
              {programme.status != null && (
                <p>Status: {String(programme.status)}</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
