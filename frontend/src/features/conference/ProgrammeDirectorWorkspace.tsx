import { useCallback, useEffect, useRef, useState } from 'react'
import { DirectorPreviewReceiver } from './broadcast/DirectorPreviewReceiver.ts'
import { ProgrammeOutputReceiver } from './broadcast/ProgrammeOutputReceiver.ts'
import { apiPath } from '../../app-paths'
import './ProgrammeDirectorWorkspace.css'

type Reporter = {
  id: string
  name: string
  ready: boolean
}

type DirectorState = {
  status: string
  onAir: string | null
  previewId: string | null
  directorOnline: boolean
  reporters: Reporter[]
}

type StagedTransition = {
  id: string
  reporterId: string
  participantId: string
  status: 'pending'
}

export default function ProgrammeDirectorWorkspace({
  roomId,
  onSessionPrepared
}: {
  roomId: string
  onSessionPrepared?: (sessionId: string | null) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const outputVideoRef = useRef<HTMLVideoElement | null>(null)
  const [outputStatus, setOutputStatus] = useState(
    'Programme Output disconnected'
  )
  const [previewStatus, setPreviewStatus] = useState(
    'Private preview disconnected'
  )

  const [state, setState] = useState<DirectorState | null>(null)
  const [message, setMessage] = useState('Checking Director access...')
  const [loading, setLoading] = useState(false)
  const [callingId, setCallingId] = useState<string | null>(null)
  const [callMessage, setCallMessage] = useState('')
  const [previewingId, setPreviewingId] = useState<string | null>(null)
  const [switchingAction, setSwitchingAction] = useState<
    'take-live' | 'stop-live' | null
  >(null)
  const [switchMessage, setSwitchMessage] = useState('')
  const preparationAbortRef = useRef<AbortController | null>(null)
  const [preparingSession, setPreparingSession] = useState(false)
  const [preparationMessage, setPreparationMessage] = useState('')
  const [preparedSessionId, setPreparedSessionId] =
    useState<string | null>(null)
  const [selectedReporterId, setSelectedReporterId] =
    useState('')
  const [eligibleParticipantIds, setEligibleParticipantIds] =
    useState<string[]>([])
  const [selectedParticipantId, setSelectedParticipantId] =
    useState('')
  const [previewMediaReady, setPreviewMediaReady] = useState(false)
  const [stagedTransition, setStagedTransition] =
    useState<StagedTransition | null>(null)
  const [transitionBusy, setTransitionBusy] = useState(false)
  const [transitionMessage, setTransitionMessage] = useState('')
  const transitionLockRef = useRef(false)
  const transitionAbortRef = useRef<AbortController | null>(null)
  const transitionGenerationRef = useRef(0)

  const refresh = useCallback(async (
    signal?: AbortSignal
  ): Promise<DirectorState | null> => {
    setLoading(true)

    try {
      const response = await fetch(apiPath('tv-director/state'), {
        credentials: 'same-origin',
        cache: 'no-store',
        signal
      })

      if (!response.ok) {
        setState(null)
        setMessage(
          response.status === 403
            ? 'TV Director authorization required.'
            : response.status === 401
              ? 'Sign in with an authorized TV Director account.'
              : 'Director state is temporarily unavailable.'
        )
        return null
      }

      const result = await response.json() as DirectorState
      setState(result)
      setMessage('')
      return result
    } catch (error) {
      if (signal?.aborted) return null
      setState(null)
      setMessage('Unable to contact the Director API.')
      return null
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [])

  useEffect(() => {
    return () => {
      preparationAbortRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    transitionAbortRef.current?.abort()
    transitionAbortRef.current = null
    transitionLockRef.current = false
    ++transitionGenerationRef.current
    setTransitionBusy(false)
    setStagedTransition(null)
    setTransitionMessage('')

    return () => {
      transitionAbortRef.current?.abort()
      ++transitionGenerationRef.current
    }
  }, [roomId, preparedSessionId])

  useEffect(() => {
    if (
      state?.reporters.some(
        reporter => reporter.id === selectedReporterId
      )
    ) {
      return
    }

    setSelectedReporterId(
      state?.previewId ??
      state?.reporters.find(reporter => reporter.ready)?.id ??
      ''
    )
  }, [state?.reporters, state?.previewId, selectedReporterId])

  useEffect(() => {
    setEligibleParticipantIds([])
    setSelectedParticipantId('')

    if (!roomId || !preparedSessionId) return

    const controller = new AbortController()

    async function discoverEligibleParticipants() {
      try {
        const response = await fetch(
          apiPath(
            `conferences/${encodeURIComponent(roomId)}` +
            `/participant-tv-eligible?broadcastSessionId=` +
            encodeURIComponent(preparedSessionId!)
          ),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        if (!response.ok) {
          throw new Error(
            `TV participant verification failed: HTTP ${response.status}`
          )
        }

        const result = await response.json() as {
          status?: string
          roomId?: string
          broadcastSessionId?: string
          participantIds?: unknown
        }

        if (
          result.status !== 'success' ||
          result.roomId !== roomId ||
          result.broadcastSessionId !== preparedSessionId ||
          !Array.isArray(result.participantIds) ||
          !result.participantIds.every(
            (id: unknown) => typeof id === 'string'
          )
        ) {
          throw new Error('Invalid television participant response')
        }

        if (!controller.signal.aborted) {
          const ids = result.participantIds as string[]
          setEligibleParticipantIds(ids)
          setSelectedParticipantId(ids[0] ?? '')
        }
      } catch (error) {
        if (controller.signal.aborted) return
        setTransitionMessage(
          error instanceof Error
            ? error.message
            : 'Unable to verify television participants.'
        )
      }
    }

    void discoverEligibleParticipants()

    return () => controller.abort()
  }, [roomId, preparedSessionId])

  const prepareTvSession = async () => {
    if (!roomId || !state || preparingSession) return

    const controller = new AbortController()
    preparationAbortRef.current = controller

    setPreparingSession(true)
    setPreparationMessage('')
    setPreparedSessionId(null)
    onSessionPrepared?.(null)

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(roomId)}/tv-session/prepare`
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            'csrf-token': csrf.csrfToken
          }
        }
      )

      const result = await response.json() as {
        status?: string
        broadcastSessionId?: string
        broadcasting?: boolean
        message?: string
      }

      let verifiedSessionId: string | null = null

      if (
        response.ok &&
        result.status === 'success' &&
        result.broadcastSessionId &&
        result.broadcasting === false
      ) {
        verifiedSessionId = result.broadcastSessionId
      } else if (response.status === 409) {
        // Recover only a session verified for this conference.
        // Never bypass authorization or participant consent.
        const discoveryResponse = await fetch(
          apiPath(
            `conferences/${encodeURIComponent(roomId)}/tv-session/available`
          ),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        if (discoveryResponse.ok) {
          const discovery = await discoveryResponse.json() as {
            status?: string
            available?: boolean
            broadcastSessionId?: string | null
            broadcasting?: boolean
          }

          if (
            discovery.status === 'success' &&
            discovery.available === true &&
            discovery.broadcastSessionId &&
            discovery.broadcasting === false
          ) {
            verifiedSessionId = discovery.broadcastSessionId
          }
        }
      }

      if (!verifiedSessionId) {
        throw new Error(
          result.message ||
          `TV session preparation failed: HTTP ${response.status}`
        )
      }

      if (controller.signal.aborted) return

      setPreparedSessionId(verifiedSessionId)
      onSessionPrepared?.(verifiedSessionId)
      setPreparationMessage(
        'TV session prepared. Broadcasting has not started.'
      )
    } catch (error) {
      if (!controller.signal.aborted) {
        setPreparationMessage(
          error instanceof Error
            ? error.message
            : 'TV session preparation failed.'
        )
      }
    } finally {
      if (!controller.signal.aborted) {
        setPreparingSession(false)
      }
      if (preparationAbortRef.current === controller) {
        preparationAbortRef.current = null
      }
    }
  }

  const callReporter = async (reporterId: string) => {
    if (callingId) return

    setCallingId(reporterId)
    setCallMessage('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const response = await fetch(
        apiPath('tv-director/call'),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ reporterId })
        }
      )

      if (!response.ok) {
        throw new Error(
          'Director CALL failed: HTTP ' + response.status
        )
      }

      setCallMessage('CALL signal sent to reporter.')
      await refresh()
    } catch (error) {
      setCallMessage(
        error instanceof Error
          ? error.message
          : 'Director CALL failed.'
      )
    } finally {
      setCallingId(null)
    }
  }

  const previewReporter = async (reporterId: string) => {
    if (previewingId || callingId) return

    setPreviewingId(reporterId)
    setPreviewMediaReady(false)
    setCallMessage('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const response = await fetch(
        apiPath('tv-director/preview'),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ reporterId })
        }
      )

      if (!response.ok) {
        throw new Error(
          'Director PREVIEW failed: HTTP ' + response.status
        )
      }

      setCallMessage('Private PREVIEW source selected.')
      await refresh()
    } catch (error) {
      setCallMessage(
        error instanceof Error
          ? error.message
          : 'Director PREVIEW failed.'
      )
    } finally {
      setPreviewingId(null)
    }
  }


  const controlTransmission = async (
    reporterId: string,
    action: 'take-live' | 'stop-live'
  ) => {
    if (switchingAction || callingId || previewingId) return

    setSwitchingAction(action)
    setSwitchMessage('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const response = await fetch(
        apiPath(`tv-director/${action}`),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({ reporterId })
        }
      )

      if (!response.ok) {
        throw new Error(
          'Director ' + action + ' failed: HTTP ' +
          response.status
        )
      }

      setSwitchMessage(
        action === 'take-live'
          ? 'Reporter transmission started.'
          : 'Reporter transmission stopped.'
      )

      await refresh()
    } catch (error) {
      setSwitchMessage(
        error instanceof Error
          ? error.message
          : 'Director transmission control failed.'
      )
    } finally {
      setSwitchingAction(null)
    }
  }

  const controlStagedTransition = async (
    action: 'prepare-switch' | 'commit-switch' | 'cancel-switch'
  ) => {
    if (
      transitionLockRef.current ||
      !roomId ||
      (action !== 'cancel-switch' && (!state || !preparedSessionId))
    ) return

    const activeTransition = stagedTransition
    const reporterId =
      action === 'cancel-switch'
        ? activeTransition?.reporterId ?? ''
        : selectedReporterId
    const participantId =
      action === 'cancel-switch'
        ? activeTransition?.participantId ?? ''
        : selectedParticipantId

    if (
      !reporterId ||
      (action !== 'cancel-switch' &&
        !state?.reporters.some(
          reporter => reporter.id === reporterId && reporter.ready
        )) ||
      (action === 'prepare-switch' &&
        (!state?.onAir ||
          reporterId === state?.onAir ||
          state?.previewId !== reporterId ||
          !previewMediaReady ||
          !eligibleParticipantIds.includes(participantId))) ||
      (action === 'commit-switch' &&
        (!activeTransition ||
          activeTransition.status !== 'pending' ||
          activeTransition.reporterId !== reporterId ||
          activeTransition.participantId !== participantId)) ||
      (action === 'cancel-switch' &&
        (!activeTransition || activeTransition.status !== 'pending'))
    ) {
      setTransitionMessage(
        'Select an authorized, ready reporter with verified preview and participant consent.'
      )
      return
    }

    const controller = new AbortController()
    const generation = ++transitionGenerationRef.current
    transitionAbortRef.current = controller
    transitionLockRef.current = true
    setTransitionBusy(true)
    setTransitionMessage('')

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const response = await fetch(
        apiPath(`conferences/${encodeURIComponent(roomId)}/tv-control`),
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            action,
            reporterId,
            broadcastSessionId:
              action === 'cancel-switch'
                ? undefined
                : preparedSessionId!,
            participantId:
              action === 'cancel-switch' ? undefined : participantId,
            transitionId:
              action === 'prepare-switch'
                ? undefined
                : activeTransition?.id
          })
        }
      )

      const result = await response.json() as {
        status?: string
        success?: boolean
        action?: string
        roomId?: string
        reporterId?: string
        transitionId?: string
        transitionStatus?: string
        switchingExecuted?: boolean
        message?: string
      }

      if (!response.ok) {
        throw new Error(
          result.message ??
          `Conference reporter transition failed: HTTP ${response.status}`
        )
      }

      const expectedStatus = {
        'prepare-switch': 'pending',
        'commit-switch': 'committed',
        'cancel-switch': 'cancelled'
      }[action]

      if (
        result.status !== 'success' ||
        result.success !== true ||
        result.action !== action ||
        result.roomId !== roomId ||
        result.reporterId !== reporterId ||
        typeof result.transitionId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          result.transitionId
        ) ||
        (action !== 'prepare-switch' &&
          result.transitionId !== activeTransition?.id) ||
        result.transitionStatus !== expectedStatus ||
        result.switchingExecuted !== (action === 'commit-switch')
      ) {
        throw new Error('Transition confirmation did not match the request.')
      }

      if (generation !== transitionGenerationRef.current) return

      if (action === 'prepare-switch') {
        setStagedTransition({
          id: result.transitionId,
          reporterId,
          participantId,
          status: 'pending'
        })
        setTransitionMessage(
          'Replacement prepared. The current broadcast remains on air until commit.'
        )
      } else if (action === 'commit-switch') {
        setStagedTransition(null)
        setTransitionMessage(
          'Reporter transition committed by the TV service.'
        )
        await refresh(controller.signal)
      } else {
        setStagedTransition(null)
        setTransitionMessage('Pending reporter transition cancelled.')
      }
    } catch (error) {
      if (
        !controller.signal.aborted &&
        generation === transitionGenerationRef.current
      ) {
        setTransitionMessage(
          error instanceof Error
            ? error.message
            : 'Conference reporter transition failed.'
        )
      }
    } finally {
      if (generation === transitionGenerationRef.current) {
        transitionLockRef.current = false
        transitionAbortRef.current = null
        setTransitionBusy(false)
      }
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [refresh])

  useEffect(() => {
    const receiver = new DirectorPreviewReceiver()
    const video = videoRef.current

    receiver.onStatus = status => {
      setPreviewStatus(status)
    }

    receiver.onStream = stream => {
      if (!video) return
      setPreviewMediaReady(false)

      video.srcObject = stream

      if (stream) {
        void video.play().catch(() => {
          setPreviewStatus(
            'Preview connected. Use video controls to enable playback.'
          )
        })
      }
    }

    void receiver.connect().catch(error => {
      setPreviewStatus(
        error instanceof Error
          ? error.message
          : 'Unable to connect private preview'
      )
    })

    return () => {
      receiver.disconnect()
      if (video) video.srcObject = null
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const updateReadiness = () => {
      setPreviewMediaReady(
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      )
    }

    video.addEventListener('loadeddata', updateReadiness)
    video.addEventListener('resize', updateReadiness)
    updateReadiness()

    return () => {
      video.removeEventListener('loadeddata', updateReadiness)
      video.removeEventListener('resize', updateReadiness)
    }
  }, [state?.previewId])

  useEffect(() => {
    const receiver = new ProgrammeOutputReceiver()
    const video = outputVideoRef.current

    receiver.onStatus = status => {
      setOutputStatus(status)
    }

    receiver.onStream = stream => {
      if (!video) return

      video.srcObject = stream

      if (stream) {
        void video.play().catch(() => {
          setOutputStatus(
            'Output connected. Use video controls to enable playback.'
          )
        })
      }
    }

    try {
      receiver.connect()
    } catch (error) {
      setOutputStatus(
        error instanceof Error
          ? error.message
          : 'Unable to connect Programme Output'
      )
    }

    return () => {
      receiver.disconnect()
      if (video) video.srcObject = null
    }
  }, [])

  return (
    <section
      className="bcc-director-workspace"
      aria-label="Programme Director Workspace"
    >
      <header className="bcc-director-header">
        <div>
          <span>BRIDE CITY TELEVISION</span>
          <h2>PROGRAMME DIRECTOR</h2>
          <p>Live television production and switching desk</p>
        </div>
        <strong>DEVELOPMENT STUDIO</strong>
      </header>

      <div className="bcc-director-monitors">
        <div className="bcc-director-monitor">
          <h3>PRIVATE PREVIEW</h3>
          <div className="bcc-director-screen">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              controls
              aria-label="Private reporter preview"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000'
              }}
            />
          </div>
          <p role="status">{previewStatus}</p>
          <p role="status">
            {previewMediaReady
              ? 'Preview frame decoded'
              : 'Waiting for a decoded reporter preview frame'}
          </p>
          <p>
            {state?.previewId
              ? `Selected reporter: ${
                  state.reporters.find(
                    reporter => reporter.id === state.previewId
                  )?.name ?? state.previewId
                }`
              : 'Awaiting authorized reporter preview'}
          </p>
        </div>

        <div className="bcc-director-monitor">
          <h3>PROGRAMME OUTPUT</h3>
          <div className="bcc-director-screen">
            <video
              ref={outputVideoRef}
              autoPlay
              playsInline
              muted
              controls
              aria-label="Live Programme Output monitor"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                background: '#000'
              }}
            />
          </div>
          <p role="status">{outputStatus}</p>
        </div>
      </div>

      <section aria-label="Conference TV Session Preparation">
        <h3>CONFERENCE TV SESSION PREPARATION</h3>
        <p>
          Prepare the selected conference for authorized television
          production. This does not start broadcasting.
        </p>
        <button
          type="button"
          disabled={
            !roomId ||
            !state ||
            preparingSession ||
            transitionBusy ||
            !!stagedTransition
          }
          onClick={() => void prepareTvSession()}
        >
          {preparingSession
            ? 'Preparing TV session...'
            : 'PREPARE TV SESSION'}
        </button>
        {!roomId && (
          <p>Select a conference before preparing its TV session.</p>
        )}
        {preparationMessage && (
          <p role="status">{preparationMessage}</p>
        )}
        {preparedSessionId && (
          <p>Prepared session ID: {preparedSessionId}</p>
        )}
      </section>

      <div className="bcc-director-bottom">
        <section>
          <h3>REPORTER SOURCES</h3>

          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? 'Checking...' : 'Refresh reporters'}
          </button>

          {message && <p role="status">{message}</p>}
          {callMessage && <p role="status">{callMessage}</p>}

          {state && (
            <>
              <p>
                Transmission: {state.onAir ? 'ON AIR' : 'OFF AIR'}
              </p>

              {state.reporters.length === 0 ? (
                <p>No reporters currently connected.</p>
              ) : (
                <ul>
                  {state.reporters.map(reporter => (
                    <li key={reporter.id}>
                      <strong>{reporter.name}</strong>
                      {' — '}
                      {reporter.ready ? 'READY' : 'NOT READY'}
                      {' — '}
                      {state.onAir === reporter.id
                        ? 'ON AIR'
                        : 'OFF AIR'}
                      {'  '}
                      <button
                        type="button"
                        disabled={
                          !reporter.ready ||
                          callingId !== null ||
                          !!stagedTransition
                        }
                        onClick={() => void callReporter(reporter.id)}
                      >
                        {callingId === reporter.id
                          ? 'Calling...'
                          : 'CALL'}
                      </button>
                      {'  '}
                      <button
                        type="button"
                        disabled={
                          !reporter.ready ||
                          callingId !== null ||
                          previewingId !== null ||
                          !!stagedTransition
                        }
                        onClick={() => void previewReporter(reporter.id)}
                      >
                        {previewingId === reporter.id
                          ? 'Previewing...'
                          : state.previewId === reporter.id
                            ? 'PREVIEW SELECTED'
                            : 'PREVIEW'}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </section>

        <section>
          <h3>TRANSMISSION CONTROL</h3>
          {switchMessage && (
            <p role="status">{switchMessage}</p>
          )}

          {!state ? (
            <p>Director transmission state unavailable.</p>
          ) : (
            <>
              <p>
                Channel: {state.onAir ? 'ON AIR' : 'AVAILABLE'}
              </p>

              <p>
                Selected source: {
                  state.reporters.find(
                    reporter => reporter.id === state.previewId
                  )?.name ?? 'None'
                }
              </p>

              <button
                type="button"
                disabled={
                  !state.previewId ||
                  state.onAir !== null ||
                  !state.reporters.some(
                    reporter =>
                      reporter.id === state.previewId &&
                      reporter.ready
                  ) ||
                  switchingAction !== null ||
                  callingId !== null ||
                  previewingId !== null ||
                  transitionBusy ||
                  !!stagedTransition
                }
                onClick={() => {
                  if (state.previewId) {
                    void controlTransmission(
                      state.previewId,
                      'take-live'
                    )
                  }
                }}
              >
                {switchingAction === 'take-live'
                  ? 'Starting transmission...'
                  : 'TAKE LIVE'}
              </button>

              {'  '}

              <button
                type="button"
                disabled={
                  !state.onAir ||
                  switchingAction !== null ||
                  callingId !== null ||
                  previewingId !== null ||
                  transitionBusy ||
                  !!stagedTransition
                }
                onClick={() => {
                  if (state.onAir) {
                    void controlTransmission(
                      state.onAir,
                      'stop-live'
                    )
                  }
                }}
              >
                {switchingAction === 'stop-live'
                  ? 'Stopping transmission...'
                  : 'STOP LIVE'}
              </button>

              <p>
                Conference-owned broadcasts are protected
                from these Director controls.
              </p>

              <hr />
              <h4>STAGED REPORTER SWITCH</h4>
              <p>
                Prepare a consented replacement, then commit only after the
                TV service confirms the switch. No UI readiness claim is
                treated as an authorization; the current source stays on air
                until a matching commit confirmation is received.
              </p>

              {!preparedSessionId ? (
                <p>Prepare an authorized TV session before staging a switch.</p>
              ) : (
                <>
                  <label className="bcc-director-field">
                    Replacement reporter
                    <select
                      value={selectedReporterId}
                      disabled={transitionBusy || !!stagedTransition}
                      onChange={event => {
                        setPreviewMediaReady(false)
                        setSelectedReporterId(event.target.value)
                      }}
                    >
                      <option value="">Select a ready reporter</option>
                      {state.reporters
                        .filter(
                          reporter =>
                            reporter.ready &&
                            reporter.id !== state.onAir
                        )
                        .map(reporter => (
                          <option key={reporter.id} value={reporter.id}>
                            {reporter.name}
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className="bcc-director-field">
                    Consented conference participant
                    <select
                      value={selectedParticipantId}
                      disabled={
                        transitionBusy ||
                        !!stagedTransition ||
                        eligibleParticipantIds.length === 0
                      }
                      onChange={event =>
                        setSelectedParticipantId(event.target.value)
                      }
                    >
                      <option value="">Select a consented participant</option>
                      {eligibleParticipantIds.map(participantId => (
                        <option key={participantId} value={participantId}>
                          Participant {participantId.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                  </label>

                  {eligibleParticipantIds.length === 0 && (
                    <p>
                      No participants with verified consent are available
                      for this TV session.
                    </p>
                  )}

                  <p>
                    Preview readiness:{' '}
                    {state.previewId === selectedReporterId &&
                    previewMediaReady
                      ? 'READY'
                      : 'NOT READY — select PREVIEW for the replacement'}
                  </p>

                  {stagedTransition && (
                  <p>
                    Pending transition {stagedTransition.id.slice(0, 8)}
                  </p>
                  )}

                  <div className="bcc-director-transition-actions">
                    {!stagedTransition ? (
                      <button
                        type="button"
                        disabled={
                          transitionBusy ||
                          switchingAction !== null ||
                          callingId !== null ||
                          previewingId !== null ||
                          !state.onAir ||
                          !selectedReporterId ||
                          !selectedParticipantId ||
                          state.previewId !== selectedReporterId ||
                          !previewMediaReady ||
                          !eligibleParticipantIds.includes(
                            selectedParticipantId
                          )
                        }
                        onClick={() =>
                          void controlStagedTransition('prepare-switch')
                        }
                      >
                        {transitionBusy
                          ? 'Preparing transition...'
                          : 'PREPARE REPLACEMENT'}
                      </button>
                    ) : stagedTransition.status === 'pending' ? (
                      <>
                        <button
                          type="button"
                          disabled={
                            transitionBusy ||
                            switchingAction !== null ||
                            callingId !== null ||
                            previewingId !== null
                          }
                          onClick={() =>
                            void controlStagedTransition('commit-switch')
                          }
                        >
                          {transitionBusy
                            ? 'Confirming transition...'
                            : 'COMMIT SWITCH'}
                        </button>
                        <button
                          type="button"
                          disabled={transitionBusy}
                          onClick={() =>
                            void controlStagedTransition('cancel-switch')
                          }
                        >
                          CANCEL STAGED SWITCH
                        </button>
                      </>
                    ) : null}
                  </div>
                </>
              )}

              {transitionMessage && (
                <p role="status">{transitionMessage}</p>
              )}
            </>
          )}
        </section>
      </div>
    </section>
  )
}
