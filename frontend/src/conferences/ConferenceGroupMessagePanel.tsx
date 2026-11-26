import { useEffect, useRef, useState, type FormEvent } from 'react'
import { apiPath } from '../app-paths'
import './ConferenceGroupMessagePanel.css'

type Message = {
  id: string
  body: string
  createdAt: string
  senderName: string
}

async function responseError(response: Response): Promise<Error> {
  try {
    const body = await response.json() as { message?: string }
    if (body.message) return new Error(body.message)
  } catch {}
  return new Error(`Group messaging unavailable (${response.status})`)
}

export default function ConferenceGroupMessagePanel({
  roomId,
  enabled
}: {
  roomId: string
  enabled: boolean
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const pollLock = useRef(false)

  useEffect(() => {
    if (!enabled || !roomId) {
      setMessages([])
      setReady(false)
      setStatus('')
      return
    }

    const controller = new AbortController()
    let active = true

    async function refresh(initial: boolean) {
      if (pollLock.current) return
      pollLock.current = true
      try {
        const query = new URLSearchParams()
        if (!initial) {
          const last = messages.at(-1)
          if (last) {
            query.set('afterCreatedAt', last.createdAt)
            query.set('afterId', last.id)
          }
        }
        const suffix = query.size > 0 ? `?${query.toString()}` : ''
        const response = await fetch(
          apiPath(`conferences/${encodeURIComponent(roomId)}/group-messages${suffix}`),
          { credentials: 'include', cache: 'no-store', signal: controller.signal }
        )
        if (!response.ok) throw await responseError(response)
        const result = await response.json() as { messages?: Message[] }
        if (!active) return
        const next = Array.isArray(result.messages) ? result.messages : []
        setMessages(previous =>
          initial ? next : [...previous, ...next.filter(
            item => !previous.some(existing => existing.id === item.id)
          )]
        )
        setReady(true)
        setStatus('')
      } catch (error) {
        if (!active || controller.signal.aborted) return
        setReady(false)
        setStatus(error instanceof Error ? error.message : 'Group messaging unavailable')
      } finally {
        pollLock.current = false
      }
    }

    void refresh(true)
    const interval = window.setInterval(() => void refresh(false), 5000)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(interval)
    }
  }, [enabled, roomId])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || busy || !draft.trim()) return
    setBusy(true)
    setStatus('')
    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include',
        cache: 'no-store'
      })
      if (!csrfResponse.ok) throw await responseError(csrfResponse)
      const csrf = await csrfResponse.json() as { csrfToken?: string }
      if (!csrf.csrfToken) throw new Error('CSRF token unavailable')

      const response = await fetch(
        apiPath(`conferences/${encodeURIComponent(roomId)}/group-messages`),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ body: draft })
        }
      )
      if (!response.ok) throw await responseError(response)
      setDraft('')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Message could not be sent')
    } finally {
      setBusy(false)
    }
  }

  if (!enabled || !roomId) return null

  return (
    <section className="bcc-group-messages" aria-labelledby="bcc-group-messages-title">
      <header>
        <span>CONFERENCE</span>
        <h3 id="bcc-group-messages-title">Group conversation</h3>
      </header>
      <ol aria-live="polite">
        {messages.map(message => (
          <li key={message.id}>
            <div>
              <strong>{message.senderName}</strong>
              <time dateTime={message.createdAt}>
                {new Date(message.createdAt).toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit'
                })}
              </time>
            </div>
            <p>{message.body}</p>
          </li>
        ))}
        {ready && messages.length === 0 && (
          <li className="bcc-group-messages-empty">No group messages yet.</li>
        )}
      </ol>
      <form onSubmit={send}>
        <label htmlFor="bcc-group-message">Message the group</label>
        <textarea
          id="bcc-group-message"
          value={draft}
          onChange={event => setDraft(event.target.value)}
          maxLength={4000}
          rows={3}
          disabled={!ready || busy}
        />
        <button type="submit" disabled={!ready || busy || !draft.trim()}>
          {busy ? 'Sending...' : 'Send message'}
        </button>
      </form>
      <p role="status">{status || (ready ? 'Public group history refreshes automatically.' : 'Checking group-message access…')}</p>
    </section>
  )
}
