import { useEffect, useState, type FormEvent } from 'react'
import { apiPath } from '../app-paths'
import './ConferenceInteractionPanel.css'

type Interaction = {
  id: string
  kind: 'vote' | 'judging'
  responseMode: 'single_choice' | 'multiple_choice' | 'score'
  title: string
  instructions?: string
  choices?: unknown
  criteria?: unknown
  status: 'draft' | 'open' | 'closed' | 'published' | 'cancelled'
}

async function getError(response: Response): Promise<Error> {
  try {
    const body = await response.json() as { message?: string }
    if (body.message) return new Error(body.message)
  } catch {}
  return new Error(`Conference interactions unavailable (${response.status})`)
}

export default function ConferenceInteractionPanel({
  roomId,
  enabled
}: {
  roomId: string
  enabled: boolean
}) {
  const [interactions, setInteractions] = useState<Interaction[]>([])
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!enabled || !roomId) return
    const controller = new AbortController()
    async function load() {
      try {
        const response = await fetch(
          apiPath(`conferences/${encodeURIComponent(roomId)}/interactions`),
          { credentials: 'include', cache: 'no-store', signal: controller.signal }
        )
        if (!response.ok) throw await getError(response)
        const result = await response.json() as { interactions?: Interaction[] }
        setInteractions(Array.isArray(result.interactions) ? result.interactions : [])
        setStatus('')
      } catch (error) {
        if (controller.signal.aborted) return
        setStatus(error instanceof Error ? error.message : 'Interactions unavailable')
      }
    }
    void load()
    return () => controller.abort()
  }, [enabled, roomId])

  async function submitChoice(
    event: FormEvent<HTMLFormElement>,
    interaction: Interaction
  ) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const choiceIds = interaction.responseMode === 'multiple_choice'
      ? form.getAll('choice')
        .filter((value): value is string => typeof value === 'string')
      : [form.get('choice')]
        .filter((value): value is string => typeof value === 'string')
    if (choiceIds.length === 0) {
      setStatus('Select a voting choice.')
      return
    }
    await submitPayload(interaction.id, { choiceIds })
  }

  async function submitPayload(
    interactionId: string,
    payload: { choiceIds?: string[]; scores?: Array<{ criterionId: string; value: number }> }
  ) {
    setBusy(true)
    setStatus('')
    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'include',
        cache: 'no-store'
      })
      if (!csrfResponse.ok) throw await getError(csrfResponse)
      const csrf = await csrfResponse.json() as { csrfToken?: string }
      if (!csrf.csrfToken) throw new Error('CSRF token unavailable')
      const response = await fetch(
        apiPath(`conferences/${encodeURIComponent(roomId)}/interactions/${encodeURIComponent(interactionId)}/responses`),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify(payload)
        }
      )
      if (!response.ok) throw await getError(response)
      setStatus('Response submitted.')
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Response could not be submitted')
    } finally {
      setBusy(false)
    }
  }

  if (!enabled || !roomId) return null

  return (
    <section className="bcc-interactions" aria-labelledby="bcc-interactions-title">
      <header>
        <span>CONFERENCE</span>
        <h3 id="bcc-interactions-title">Voting and judging</h3>
      </header>
      {interactions.map(interaction => {
        const choices = Array.isArray(interaction.choices)
          ? interaction.choices as string[]
          : []
        return (
          <article key={interaction.id}>
            <div className="bcc-interaction-heading">
              <div>
                <strong>{interaction.title}</strong>
                <span>{interaction.kind} - {interaction.status}</span>
              </div>
            </div>
            {interaction.status === 'open' && interaction.kind === 'vote' && (
              <form onSubmit={event => void submitChoice(event, interaction)}>
                <fieldset>
                  <legend>Vote choices</legend>
                  {choices.map((choice, index) => (
                    <label key={`${choice}-${index}`}>
                      <input
                        type={interaction.responseMode === 'multiple_choice' ? 'checkbox' : 'radio'}
                        name="choice"
                        value={choice}
                        disabled={busy}
                      />
                      {choice}
                    </label>
                  ))}
                </fieldset>
                <button type="submit" disabled={busy}>Submit vote</button>
              </form>
            )}
            {interaction.status === 'open' && interaction.kind === 'judging' && (
              <p>Judging submission is available to authorized judge accounts.</p>
            )}
          </article>
        )
      })}
      {interactions.length === 0 && (
        <p className="bcc-interactions-empty">
          No voting or judging exercises are currently available.
        </p>
      )}
      <p role="status">{status}</p>
    </section>
  )
}
