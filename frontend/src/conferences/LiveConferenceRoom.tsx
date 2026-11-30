import { useEffect, useRef, useState } from 'react'
import { apiPath } from '../app-paths'
import './LiveConferenceRoom.css'
import ParticipantStatus from './ParticipantStatus'
import ConferenceGroupMessagePanel from './ConferenceGroupMessagePanel'
import ConferenceInteractionPanel from './ConferenceInteractionPanel'
import { ConferenceBroadcastController } from './broadcast/ConferenceBroadcastController'
import { ConferenceTvBridge } from './broadcast/ConferenceTvBridge'
import type { ConferenceParticipant } from './ConferenceParticipant'
import {
  Room,
  RoomEvent,
  Track,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from 'livekit-client'

type ParticipantView = {
  identity: string
  name: string
  participant: RemoteParticipant
}

type BroadcastSceneLayout =
  | 'single'
  | 'grid-2'
  | 'grid-3'
  | 'grid-4'
  | 'grid-6'
  | 'speaker'
  | 'picture-in-picture'

type StudioIconName =
  | 'join'
  | 'microphone'
  | 'microphone-muted'
  | 'camera'
  | 'camera-muted'
  | 'participants'
  | 'chat'
  | 'share'
  | 'view'
  | 'more'
  | 'leave'

function StudioIcon({ name }: { name: StudioIconName }) {
  const paths: Record<StudioIconName, string> = {
    join: 'M10 17l5-5-5-5M15 12H3m9-7h7a2 2 0 012 2v10a2 2 0 01-2 2h-7',
    microphone: 'M12 2a3 3 0 00-3 3v6a3 3 0 006 0V5a3 3 0 00-3-3zm7 9a7 7 0 01-14 0m7 7v4m-4 0h8',
    'microphone-muted': 'M12 2a3 3 0 00-3 3v6a3 3 0 006 0V5a3 3 0 00-3-3zm7 9a7 7 0 01-14 0m7 7v4m-4 0h8M3 3l18 18',
    camera: 'M15 10l5-3v10l-5-3M3 6h12v12H3z',
    'camera-muted': 'M15 10l5-3v10l-5-3M3 6h12v12H3zM3 3l18 18',
    participants: 'M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2m7-10a4 4 0 100-8 4 4 0 000 8zm7-7a4 4 0 010 8m6 9v-2a4 4 0 00-3-3.87',
    chat: 'M21 11.5a8.5 8.5 0 01-8.5 8.5 8.5 8.5 0 01-4-.99L3 21l1.99-5.5a8.5 8.5 0 1116.01-4z',
    share: 'M12 16V3m-5 5l5-5 5 5M5 13v7h14v-7',
    view: 'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    leave: 'M10 17l5-5-5-5m5 5H3m9-7h7a2 2 0 012 2v10a2 2 0 01-2 2h-7',
  }

  return (
    <svg
      className="bcc-toolbar-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export default function LiveConferenceRoom({
  roomId,
  onParticipantsChange,
  onConnectionStatusChange,
  detailsPanelOpen = false,
  broadcastSessionId,
  enableBroadcastPreparation = false,
}: {
  roomId: string
  onParticipantsChange?: (participants: ConferenceParticipant[]) => void
  onConnectionStatusChange?: (status: string) => void
  detailsPanelOpen?: boolean
  broadcastSessionId?: string | null
  enableBroadcastPreparation?: boolean
}) {
  // Session context only; no authorization implied.
  void broadcastSessionId

  const roomRef = useRef<Room | null>(null)
  const broadcastControllerRef =
    useRef<ConferenceBroadcastController | null>(null)
  const tvBridgeRef = useRef<ConferenceTvBridge | null>(null)
  useEffect(() => {
    setParticipantTvConsent(null)
    setParticipantTvConsentMessage('')
    broadcastControllerRef.current
      ?.clearParticipantSelection()
  }, [roomId, broadcastSessionId])

  const [broadcastPrepared, setBroadcastPrepared] = useState(false)
  const [tvBridgeReady, setTvBridgeReady] = useState(false)
  const [tvConnectBusy, setTvConnectBusy] = useState(false)
  const tvConnectLockRef = useRef(false)
  const tvAdmissionGenerationRef = useRef(0)
  const tvAdmissionCooldownUntilRef = useRef(0)
  const [tvAdmissionCooldownSeconds, setTvAdmissionCooldownSeconds] =
    useState(0)

  useEffect(() => {
    const interval = window.setInterval(() => {
      const remaining = Math.max(
        0,
        Math.ceil(
          (tvAdmissionCooldownUntilRef.current - Date.now()) / 1000
        )
      )
      setTvAdmissionCooldownSeconds(previous =>
        previous === remaining ? previous : remaining
      )
    }, 1000)

    return () => window.clearInterval(interval)
  }, [])
  const [tvOnAir, setTvOnAir] = useState(false)
  const [tvSwitchBusy, setTvSwitchBusy] = useState(false)
  const tvSwitchLockRef = useRef(false)
  const [tvConsent, setTvConsent] = useState(false)
  const [tvConsentBusy, setTvConsentBusy] = useState(false)
  const [tvConsentMessage, setTvConsentMessage] = useState('')

  const tvParticipantRequestGenerationRef = useRef(0)
  const pendingTvParticipantIdRef = useRef<string | null>(null)
  const tvSelectionLockRef = useRef(false)
  const previousTvSessionRef = useRef<string | null>(broadcastSessionId ?? null)
  const currentTvSessionRef = useRef<string | null>(broadcastSessionId ?? null)
  currentTvSessionRef.current = broadcastSessionId ?? null
  const [selectedTvParticipantId, setSelectedTvParticipantId] =
    useState('')
  const [tvLayout, setTvLayout] =
    useState<BroadcastSceneLayout>('single')
  const [selectedTvParticipantIds, setSelectedTvParticipantIds] =
    useState<string[]>([])
  const [draftTvLayout, setDraftTvLayout] =
    useState<BroadcastSceneLayout>('single')
  const [draftTvParticipantIds, setDraftTvParticipantIds] =
    useState<string[]>([])
  const [tvParticipantVolumes, setTvParticipantVolumes] =
    useState<Record<string, number>>({})
  const [tvSceneZoom, setTvSceneZoom] = useState(1)
  const [tvSceneCropX, setTvSceneCropX] = useState(0)
  const [tvSceneCropY, setTvSceneCropY] = useState(0)
  const [tvSceneAspect, setTvSceneAspect] =
    useState<'16:9' | '4:3' | '1:1'>('16:9')
  const [tvParticipantSelectionBusy, setTvParticipantSelectionBusy] =
    useState(false)
  const [tvParticipantSelectionMessage, setTvParticipantSelectionMessage] =
    useState('No participant authorized for television.')

  const [participantTvConsent, setParticipantTvConsent] =
    useState<boolean | null>(null)
  const [participantTvConsentBusy, setParticipantTvConsentBusy] =
    useState(false)
  const [participantTvConsentMessage, setParticipantTvConsentMessage] =
    useState('')

  const localVideoRef = useRef<HTMLVideoElement>(null)
  const localScreenShareRef = useRef<HTMLVideoElement>(null)
  const broadcastPreviewRef = useRef<HTMLVideoElement>(null)
  const remoteContainerRef = useRef<HTMLDivElement>(null)

  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [micEnabled, setMicEnabled] = useState(false)
  const [cameraEnabled, setCameraEnabled] = useState(false)
  const [microphoneAllowed, setMicrophoneAllowed] = useState(false)
  const [cameraAllowed, setCameraAllowed] = useState(false)
  const [screenShareAllowed, setScreenShareAllowed] = useState(false)
  const [screenShareEnabled, setScreenShareEnabled] = useState(false)
  const [audioOnly, setAudioOnly] = useState(false)
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false)
  const [participants, setParticipants] =
    useState<ParticipantView[]>([])
  const [tvEligibleParticipantIds, setTvEligibleParticipantIds] =
    useState<string[]>([])
  const [tvEligibilityMessage, setTvEligibilityMessage] =
    useState('')
  const [tvTileRevision, setTvTileRevision] = useState(0)
  const [message, setMessage] =
    useState('Ready to connect')
  const [viewMode, setViewMode] =
    useState<'speaker' | 'gallery' | 'presentation'>('speaker')
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)

  const hasPresentationTrack =
    screenShareEnabled ||
    participants.some(participant =>
      Array.from(participant.participant.trackPublications.values()).some(
        publication => publication.source === Track.Source.ScreenShare
      )
    )

  useEffect(() => {
    onConnectionStatusChange?.(
      connecting ? 'Connecting' : connected ? 'Connected' : 'Not connected'
    )
  }, [connected, connecting, onConnectionStatusChange])

  useEffect(() => {
    if (!connected) setMoreMenuOpen(false)
  }, [connected])

  function refreshParticipants(room: Room) {
    const remote = Array.from(room.remoteParticipants.values())

    setParticipants(
      remote.map(p => ({
        identity: p.identity,
        name: p.name || p.identity,
        participant: p,
      }))
    )
    remoteContainerRef.current
      ?.querySelectorAll<HTMLElement>('.bcc-remote-participant-tile')
      .forEach(tile => {
        const identity = tile.getAttribute('data-participant')
        const participant = remote.find(item => item.identity === identity)
        tile.dataset.isSpeaking = String(participant?.isSpeaking ?? false)
      })

    const snapshot: ConferenceParticipant[] = [
      {
        identity: room.localParticipant.identity,
        name: room.localParticipant.name ||
          room.localParticipant.identity || 'You',
        isLocal: true,
        microphoneEnabled: room.localParticipant.isMicrophoneEnabled,
        cameraEnabled: room.localParticipant.isCameraEnabled,
        isSpeaking: room.localParticipant.isSpeaking,
      },
      ...remote.map(p => ({
        identity: p.identity,
        name: p.name || p.identity,
        isLocal: false,
        microphoneEnabled: p.isMicrophoneEnabled,
        cameraEnabled: p.isCameraEnabled,
        isSpeaking: p.isSpeaking,
      })),
    ]

    onParticipantsChange?.(snapshot)
  }

  function mediaErrorMessage(error: unknown, device: string): string {
    const name = error instanceof Error ? error.name : ''

    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return `Allow ${device} access in your browser settings, then try again.`
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return `No ${device} was found. Connect a device and try again.`
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return `${device} is unavailable or already in use by another application.`
    }

    return error instanceof Error
      ? error.message
      : `Unable to access ${device}.`
  }

  async function enableAudioPlayback() {
    const room = roomRef.current
    if (!room) return

    try {
      await room.startAudio()
      setAudioPlaybackBlocked(!room.canPlaybackAudio)
      setMessage(
        room.canPlaybackAudio
          ? 'Conference audio playback enabled.'
          : 'Tap Enable Conference Audio again to allow playback.'
      )
    } catch (error) {
      setAudioPlaybackBlocked(true)
      setMessage(mediaErrorMessage(error, 'conference audio playback'))
    }
  }

  async function toggleAudioOnly() {
    const next = !audioOnly
    const room = roomRef.current

    if (next && room && cameraEnabled) {
      try {
        await room.localParticipant.setCameraEnabled(false)
      } catch (error) {
        setMessage(mediaErrorMessage(error, 'camera'))
        return
      }

      setCameraEnabled(false)
      broadcastControllerRef.current?.stream.removeVideo(
        room.localParticipant.identity + ':camera'
      )
      refreshParticipants(room)
    }

    setAudioOnly(next)
  }

  function attachRemoteTrack(
    track: RemoteTrack,
    publication: RemoteTrackPublication,
    participant: RemoteParticipant
  ) {
    const container = remoteContainerRef.current
    if (!container) return

    const id =
      'remote-' + participant.identity.replace(/[^a-zA-Z0-9_-]/g, '_')
      + '-' + publication.trackSid

    if (document.getElementById(id)) return

    const element = track.attach()
    element.id = id

    if (enableBroadcastPreparation) {
      broadcastControllerRef.current?.adapter.addTrack(
        participant.identity,
        publication.trackSid,
        track,
        element
      )
    }
    element.setAttribute('data-participant', participant.identity)

    if (track.kind === Track.Kind.Video) {
      const video = element as HTMLVideoElement
      video.setAttribute('playsinline', 'true')
      video.setAttribute('autoplay', 'true')
    }

    if (track.kind === Track.Kind.Video) {
      const tile = document.createElement('div')
      tile.className = 'bcc-remote-participant-tile'
      tile.setAttribute('data-participant', participant.identity)
      if (publication.source === Track.Source.ScreenShare) {
        tile.classList.add('is-screen-share')
      }

      const label = document.createElement('div')
      label.className = 'bcc-remote-participant-label'
      label.textContent =
        publication.source === Track.Source.ScreenShare
          ? `${participant.name || participant.identity} · Screen sharing`
          : participant.name || participant.identity

      tile.appendChild(element)
      tile.appendChild(label)
      container.appendChild(tile)
      setTvTileRevision(value => value + 1)
    } else {
      // Audio remains attached independently for playback.
      container.appendChild(element)
    }
  }

  function detachRemoteTrack(track: RemoteTrack) {
    if (enableBroadcastPreparation) {
      const adapter = broadcastControllerRef.current?.adapter

      track.detach().forEach(element => {
        const participantId = element.getAttribute('data-participant')
        if (participantId) {
          const trackId = element.id.split('-').pop()
          if (trackId) {
            adapter?.removeTrack(
              `${participantId}:${trackId}`
            )
          }
        }
        const parent = element.parentElement
        if (parent?.classList.contains('bcc-remote-participant-tile')) {
          parent.remove()
          setTvTileRevision(value => value + 1)
        } else {
          element.remove()
        }
      })
      return
    }

    track.detach().forEach(element => {
      const parent = element.parentElement

      if (
        parent?.classList.contains(
          'bcc-remote-participant-tile'
        )
      ) {
        parent.remove()
        setTvTileRevision(value => value + 1)
      } else {
        element.remove()
      }
    })
  }

  async function connect() {
    if (connecting || connected) return
    if (!roomId) {
      setMessage('Select a conference before joining.')
      return
    }

    setConnecting(true)
    setMessage('Requesting conference access...')

    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
      videoCaptureDefaults: {
        resolution: {
          width: 1280,
          height: 720,
        },
      },
    })

    try {
      // bcc-f200-csrf
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          method: 'GET',
          credentials: 'include',
          cache: 'no-store',
        }
      )

      if (!csrfResponse.ok) {
        throw new Error(
          'Unable to obtain CSRF token (' +
          csrfResponse.status + ')'
        )
      }

      const csrfData = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrfData.csrfToken) {
        throw new Error('CSRF token missing')
      }

      const response = await fetch(
        apiPath(`conferences/${encodeURIComponent(roomId)}/join`),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrfData.csrfToken,
          },
          body: JSON.stringify({}),
        }
      )

      if (!response.ok) {
        throw new Error(
          'Conference access unavailable (' + response.status + ')'
        )
      }

      const access = await response.json() as {
        serverUrl: string
        token: string
        permissions: {
          microphone: boolean
          camera: boolean
          screenShare: boolean
          data: boolean
        }
      }

      if (!access.serverUrl || !access.token) {
        throw new Error('Invalid conference access response')
      }

      setMicrophoneAllowed(access.permissions.microphone)
      setCameraAllowed(access.permissions.camera)
      setScreenShareAllowed(access.permissions.screenShare)

      room.on(
        RoomEvent.TrackSubscribed,
        (track, publication, participant) => {
          attachRemoteTrack(track, publication, participant)
          refreshParticipants(room)
        }
      )

      room.on(RoomEvent.TrackUnsubscribed, track => {
        detachRemoteTrack(track)
        refreshParticipants(room)
      })

      room.on(RoomEvent.ActiveSpeakersChanged, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        setAudioPlaybackBlocked(!room.canPlaybackAudio)
      })

      room.on(RoomEvent.Reconnecting, () => {
        onConnectionStatusChange?.('Reconnecting')
        setMessage('Connection interrupted; reconnecting...')
      })

      room.on(RoomEvent.Reconnected, () => {
        refreshParticipants(room)
        setConnected(true)
        onConnectionStatusChange?.('Connected')
        setMessage('Reconnected to live conference')
      })

      room.on(RoomEvent.ParticipantConnected, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.ParticipantDisconnected, participant => {
        const controller = broadcastControllerRef.current
        const disconnectedId = participant.identity

        // Invalidate pending participant authorization requests.
        ++tvParticipantRequestGenerationRef.current
        pendingTvParticipantIdRef.current = null
        setTvParticipantSelectionBusy(false)

        // Remove disconnected participants from the proposed grid.
        setDraftTvParticipantIds(current =>
          current.filter(id => id !== disconnectedId)
        )

        const selection = controller?.stream.getSelection()

        if (
          controller &&
          selection?.participantIds.includes(disconnectedId)
        ) {
          const remaining = selection.participantIds.filter(
            id => id !== disconnectedId
          )

          if (remaining.length === 0) {
            controller.clearParticipantSelection()
            setSelectedTvParticipantId('')
            setSelectedTvParticipantIds([])
            setTvLayout('single')
          } else {
            // Only remove an already selected participant.
            // Never introduce an unverified replacement.
            const nextLayout =
              remaining.length === 1
                ? 'single'
                : remaining.length === 2
                  ? 'grid-2'
                  : remaining.length === 3
                    ? 'grid-3'
                    : remaining.length === 4
                      ? 'grid-4'
                      : 'grid-6'

            controller.stream.setSelection({
              layout: nextLayout,
              participantIds: remaining
            })

            setSelectedTvParticipantId(remaining[0])
            setSelectedTvParticipantIds(remaining)
            setTvLayout(nextLayout)
          }

          setTvParticipantSelectionMessage(
            'Disconnected participant removed from TV preview. ' +
            'Existing television transport preserved.'
          )
        }

        refreshParticipants(room)
      })

      room.on(RoomEvent.TrackMuted, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.TrackUnmuted, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.TrackPublished, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.TrackUnpublished, () => {
        refreshParticipants(room)
      })

      room.on(RoomEvent.LocalTrackPublished, publication => {
        if (publication.source === Track.Source.ScreenShare) {
          setScreenShareEnabled(true)
          const screenVideo = localScreenShareRef.current
          if (screenVideo) publication.videoTrack?.attach(screenVideo)
        }
        refreshParticipants(room)
      })

      room.on(RoomEvent.LocalTrackUnpublished, publication => {
        if (publication.source === Track.Source.ScreenShare) {
          publication.videoTrack?.detach()
          setScreenShareEnabled(false)
        }
        refreshParticipants(room)
      })

      room.on(RoomEvent.Disconnected, () => {
        if (roomRef.current && roomRef.current !== room) return

        if (roomRef.current === room) {
          roomRef.current = null
        }

        invalidateTvParticipantSelection(
          'Conference disconnected. TV selection cleared.'
        )
        tvBridgeRef.current?.disconnect()
        tvBridgeRef.current = null

        for (const participant of room.remoteParticipants.values()) {
          for (const publication of participant.trackPublications.values()) {
            if (publication.track) {
              detachRemoteTrack(publication.track)
            }
          }
        }

        room.localParticipant
          .getTrackPublication(Track.Source.Camera)
          ?.videoTrack?.detach()
          .forEach(element => element.remove())

        const controller = broadcastControllerRef.current
        broadcastControllerRef.current = null
        if (controller) void controller.stop()
        if (broadcastPreviewRef.current) {
          broadcastPreviewRef.current.pause()
          broadcastPreviewRef.current.srcObject = null
        }
        if (localVideoRef.current) {
          localVideoRef.current.pause()
          localVideoRef.current.srcObject = null
        }
        remoteContainerRef.current?.replaceChildren()
        setBroadcastPrepared(false)
        setConnected(false)
        setMicEnabled(false)
        setCameraEnabled(false)
        setScreenShareEnabled(false)
        setMicrophoneAllowed(false)
        setCameraAllowed(false)
        setScreenShareAllowed(false)
        setAudioPlaybackBlocked(false)
        setMessage('Disconnected')
        onParticipantsChange?.([])
      })

      await room.connect(access.serverUrl, access.token)

      roomRef.current = room
      setAudioPlaybackBlocked(!room.canPlaybackAudio)

      if (enableBroadcastPreparation) {
        broadcastControllerRef.current =
          new ConferenceBroadcastController()
      }

      refreshParticipants(room)

      const mediaWarnings: string[] = []

      if (access.permissions?.microphone) {
        try {
          await room.localParticipant.setMicrophoneEnabled(true)
          setMicEnabled(true)
        } catch (error) {
          mediaWarnings.push(mediaErrorMessage(error, 'microphone'))
        }
      }

      if (access.permissions?.camera && !audioOnly) {
        try {
          await room.localParticipant.setCameraEnabled(true)
          setCameraEnabled(true)
        } catch (error) {
          mediaWarnings.push(mediaErrorMessage(error, 'camera'))
        }
      }

      const camera = room.localParticipant.getTrackPublication(
        Track.Source.Camera
      )

      if (camera?.videoTrack && localVideoRef.current) {
        camera.videoTrack.attach(localVideoRef.current)
      }

      setConnected(true)
      setMessage(
        mediaWarnings.length > 0
          ? `Connected. ${mediaWarnings.join(' ')}`
          : 'Connected to live conference'
      )
    } catch (error) {
      await room.disconnect()
      setMicrophoneAllowed(false)
      setCameraAllowed(false)
      setScreenShareAllowed(false)
      setMessage(
        error instanceof Error ? error.message : 'Connection failed'
      )
    } finally {
      setConnecting(false)
    }
  }

  useEffect(() => {
    if (!roomId || !broadcastSessionId || !connected) {
      setParticipantTvConsent(null)
      return
    }

    const controller = new AbortController()

    setParticipantTvConsent(null)
    setParticipantTvConsentMessage(
      'Checking your saved television consent...'
    )

    async function loadParticipantTvConsent() {
      try {
        const response = await fetch(
          apiPath(
            `conferences/${encodeURIComponent(roomId)}` +
            `/participant-tv-consent?broadcastSessionId=` +
            encodeURIComponent(broadcastSessionId!)
          ),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        const result = await response.json() as {
          status?: string
          consentStatus?: string
          message?: string
        }

        if (!response.ok || result.status !== 'success') {
          throw new Error(
            result.message ||
            `Consent status unavailable: HTTP ${response.status}`
          )
        }

        if (controller.signal.aborted) return

        const granted = result.consentStatus === 'granted'

        setParticipantTvConsent(granted)
        setParticipantTvConsentMessage(
          granted
            ? 'Your television consent is granted for this session.'
            : result.consentStatus === 'withdrawn'
              ? 'Your television consent is withdrawn.'
              : result.consentStatus === 'declined'
                ? 'You previously declined television participation.'
                : 'You have not granted television participation consent.'
        )
      } catch (error) {
        if (controller.signal.aborted) return

        setParticipantTvConsent(null)
        setParticipantTvConsentMessage(
          error instanceof Error
            ? `Unable to verify consent: ${error.message}`
            : 'Unable to verify saved television consent.'
        )
      }
    }

    void loadParticipantTvConsent()

    return () => controller.abort()
  }, [roomId, broadcastSessionId, connected])

  async function updateParticipantTvConsent(consent: boolean) {
    if (!consent) {
      invalidateTvParticipantSelection(
        'Television consent withdrawal requested. ' +
        'Local TV selection cleared.'
      )
      tvBridgeRef.current?.disconnect()
      tvBridgeRef.current = null
      setTvBridgeReady(false)
      setTvOnAir(false)
    }

    if (!roomId || !broadcastSessionId || !connected ||
        participantTvConsentBusy) {
      setParticipantTvConsentMessage(
        'Join the conference and prepare a TV session first.'
      )
      return
    }

    setParticipantTvConsentBusy(true)
    setParticipantTvConsentMessage(
      consent
        ? 'Recording your television consent...'
        : 'Withdrawing your television consent...'
    )

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain security token.')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Security token missing.')
      }

      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(roomId)}/participant-tv-consent`
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            broadcastSessionId,
            consent
          })
        }
      )

      const result = await response.json() as {
        status?: string
        consentStatus?: string
        message?: string
      }

      if (!response.ok || result.status !== 'success') {
        throw new Error(
          result.message ||
          `Participant consent failed: HTTP ${response.status}`
        )
      }

      setParticipantTvConsent(consent)

      if (!consent) {
        ++tvParticipantRequestGenerationRef.current
        pendingTvParticipantIdRef.current = null
        broadcastControllerRef.current
          ?.clearParticipantSelection()
        setSelectedTvParticipantId('')
        setSelectedTvParticipantIds([])
        setTvLayout('single')
        setDraftTvParticipantIds([])
        setDraftTvLayout('single')
        setTvParticipantSelectionBusy(false)
        setTvParticipantSelectionMessage(
          'Television consent withdrawn. Selection cleared.'
        )
      }

      setParticipantTvConsentMessage(
        consent
          ? 'Your consent is recorded for this TV session. Not broadcasting.'
          : 'Your television consent has been withdrawn.'
      )
    } catch (error) {
      setParticipantTvConsentMessage(
        error instanceof Error
          ? error.message
          : 'Participant television consent request failed.'
      )
    } finally {
      setParticipantTvConsentBusy(false)
    }
  }

  async function updateTvConsent(consent: boolean) {
    if (!roomId || tvConsentBusy) return

    setTvConsentBusy(true)
    setTvConsentMessage('Updating TV authorization...')

    try {
      const csrfResponse = await fetch(apiPath('auth/csrf-token'), {
        credentials: 'same-origin',
        cache: 'no-store',
      })

      if (!csrfResponse.ok) {
        throw new Error('Unable to obtain security token.')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Security token missing.')
      }

      const response = await fetch(
        apiPath(
          `conferences/${encodeURIComponent(roomId)}/tv-consent`
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken,
          },
          body: JSON.stringify({ consent }),
        }
      )

      const body = await response.json() as {
        message?: string
      }

      if (!response.ok) {
        throw new Error(
          body.message ?? `TV authorization failed: HTTP ${response.status}`
        )
      }

      setTvConsent(consent)
      setTvConsentMessage(
        consent
          ? 'TV authorization granted. Not broadcasting.'
          : 'TV authorization withdrawn.'
      )
    } catch (error) {
      setTvConsentMessage(
        error instanceof Error
          ? error.message
          : 'TV authorization request failed.'
      )
    } finally {
      setTvConsentBusy(false)
    }
  }

  async function switchConferenceTv(
    action: 'take-live' | 'stop-live'
  ) {
    const bridge = tvBridgeRef.current
    const reporterId = bridge?.reporterId

    if (!roomId || !tvConsent || !reporterId ||
        bridge?.status !== 'ready') {
      setMessage('Connect and authorize television first.')
      return
    }

    if (tvSwitchLockRef.current) {
      setMessage('Television switching already in progress.')
      return
    }

    if (tvSelectionLockRef.current) {
      setMessage(
        'Wait for participant selection before switching television.'
      )
      return
    }

    if (action === 'take-live' && tvOnAir) {
      setMessage('Conference is already marked LIVE.')
      return
    }

    if (action === 'stop-live' && !tvOnAir) {
      setMessage('Conference is not marked LIVE.')
      return
    }

    tvSwitchLockRef.current = true
    setTvSwitchBusy(true)

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        { credentials: 'include' }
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
          'conferences/' +
          encodeURIComponent(roomId) +
          '/tv-control'
        ),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            action,
            reporterId,
            ...(action === "take-live" ? { broadcastSessionId, participantId: selectedTvParticipantId } : {})
          })
        }
      )

      if (!response.ok) {
        throw new Error(
          'TV switching rejected: HTTP ' + response.status
        )
      }

      const result = await response.json() as {
        status?: string
        switchingExecuted?: boolean
      }

      if (
        result.status !== 'success' ||
        result.switchingExecuted !== true
      ) {
        throw new Error('TV switching was not completed')
      }

      setTvOnAir(action === 'take-live')

      setMessage(
        action === 'take-live'
          ? 'Conference is now LIVE on television.'
          : 'Television transmission stopped. Conference continues.'
      )
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Television switching failed.'
      )
    } finally {
      tvSwitchLockRef.current = false
      setTvSwitchBusy(false)
    }
  }

  function invalidateTvParticipantSelection(
    message: string
  ): void {
    ++tvAdmissionGenerationRef.current
    tvConnectLockRef.current = false
    setTvConnectBusy(false)
    ++tvParticipantRequestGenerationRef.current
    pendingTvParticipantIdRef.current = null
    broadcastControllerRef.current?.clearParticipantSelection()
    setSelectedTvParticipantId('')
    setSelectedTvParticipantIds([])
    setTvLayout('single')
    setDraftTvParticipantIds([])
    setDraftTvLayout('single')
    setTvParticipantSelectionBusy(false)
    setTvParticipantSelectionMessage(message)
  }

  useEffect(() => {
    const currentSession = broadcastSessionId ?? null

    if (previousTvSessionRef.current === currentSession) {
      return
    }

    previousTvSessionRef.current = currentSession

    ++tvAdmissionGenerationRef.current
    tvConnectLockRef.current = false
    setTvConnectBusy(false)
    tvBridgeRef.current?.disconnect()
    tvBridgeRef.current = null
    setTvBridgeReady(false)
    setTvOnAir(false)

    ++tvParticipantRequestGenerationRef.current
    pendingTvParticipantIdRef.current = null

    broadcastControllerRef.current?.clearParticipantSelection()

    setSelectedTvParticipantId('')
    setSelectedTvParticipantIds([])
    setTvLayout('single')
    setDraftTvParticipantIds([])
    setDraftTvLayout('single')
    setTvParticipantSelectionBusy(false)
    setTvParticipantSelectionMessage(
      'Television session changed. Select a participant again.'
    )
  }, [broadcastSessionId])

  // Director-only, read-only participant discovery.
  // No automatic selection, polling, or TAKE LIVE.
  useEffect(() => {
    setTvEligibleParticipantIds([])
    setTvEligibilityMessage('')

    if (
      !enableBroadcastPreparation ||
      !connected ||
      !roomId ||
      !broadcastSessionId
    ) {
      return
    }

    const controller = new AbortController()

    async function discoverEligibleParticipants() {
      try {
        const response = await fetch(
          apiPath(
            'conferences/' +
            encodeURIComponent(roomId) +
            '/participant-tv-eligible?broadcastSessionId=' +
            encodeURIComponent(broadcastSessionId!)
          ),
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        if (!response.ok) {
          if (!controller.signal.aborted) {
            setTvEligibilityMessage(
              'TV participant discovery unavailable: HTTP ' +
              response.status
            )
          }
          return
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
          result.broadcastSessionId !== broadcastSessionId ||
          !Array.isArray(result.participantIds) ||
          !result.participantIds.every(
            (id: unknown) => typeof id === 'string'
          )
        ) {
          throw new Error('Invalid TV discovery response')
        }

        if (!controller.signal.aborted) {
          setTvEligibleParticipantIds(result.participantIds)
          setTvEligibilityMessage('')
        }
      } catch {
        if (!controller.signal.aborted) {
          setTvEligibleParticipantIds([])
          setTvEligibilityMessage(
            'Unable to verify eligible TV participants.'
          )
        }
      }
    }

    void discoverEligibleParticipants()

    return () => controller.abort()
  }, [
    enableBroadcastPreparation,
    connected,
    roomId,
    broadcastSessionId
  ])

  useEffect(() => {
    const container = remoteContainerRef.current
    if (!container) return

    const tiles = container.querySelectorAll<HTMLElement>(
      '.bcc-remote-participant-tile'
    )

    tiles.forEach(tile => {
      const id = tile.getAttribute('data-participant')
      const eligible =
        Boolean(id) &&
        tvEligibleParticipantIds.includes(id!) &&
        participants.some(p => p.identity === id)

      const selectable =
        enableBroadcastPreparation &&
        connected &&
        eligible &&
        !tvOnAir &&
        !tvSwitchLockRef.current &&
        !tvSelectionLockRef.current

      const selected =
        Boolean(id) &&
        selectedTvParticipantId === id

      tile.tabIndex = selectable ? 0 : -1
      tile.setAttribute('role', 'button')
      tile.setAttribute('aria-disabled', String(!selectable))
      tile.setAttribute('aria-pressed', String(selected))
      tile.setAttribute(
        'aria-label',
        (tile.querySelector(
          '.bcc-remote-participant-label'
        )?.textContent || 'Participant') +
        (selected ? ' — selected for TV preview' : '') +
        (eligible ? '' : ' — not TV eligible')
      )

      tile.style.cursor = selectable ? 'pointer' : 'default'
      tile.style.outline = selected
        ? '3px solid #22c55e'
        : ''
      tile.style.outlineOffset = selected ? '-3px' : ''
    })
  }, [
    participants,
    tvEligibleParticipantIds,
    selectedTvParticipantId,
    enableBroadcastPreparation,
    connected,
    tvOnAir,
    tvParticipantSelectionBusy,
    tvTileRevision
  ])

  async function authorizeTvGrid(
    layout: BroadcastSceneLayout,
    participantIds: string[]
  ): Promise<void> {
    if (
      tvOnAir ||
      tvSwitchLockRef.current ||
      tvSelectionLockRef.current
    ) {
      setTvParticipantSelectionMessage(
        'Television is live or selection is busy.'
      )
      return
    }

    const controller = broadcastControllerRef.current
    const session = broadcastSessionId
    const room = roomRef.current

    const limits = {
      single: 1,
      'grid-2': 2,
      'grid-3': 3,
      'grid-4': 4,
      'grid-6': 6,
      speaker: 4,
      'picture-in-picture': 2
    }

    if (
      !enableBroadcastPreparation ||
      !connected ||
      !controller ||
      !room ||
      !session ||
      participantIds.length === 0 ||
      participantIds.length > limits[layout] ||
      new Set(participantIds).size !== participantIds.length
    ) {
      setTvParticipantSelectionMessage(
        'Invalid television grid selection.'
      )
      return
    }

    tvSelectionLockRef.current = true
    const generation =
      ++tvParticipantRequestGenerationRef.current

    setTvParticipantSelectionBusy(true)

    try {
      const directorResponse = await fetch(
        apiPath('tv-director/state'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!directorResponse.ok) {
        throw new Error('TV state unavailable.')
      }

      const director = await directorResponse.json() as {
        status?: string
        onAir?: string | null
      }

      if (
        director.status !== 'success' ||
        director.onAir !== null
      ) {
        throw new Error(
          'Television is live or state is uncertain.'
        )
      }

      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Security token unavailable.')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Security token missing.')
      }

      const authorized: string[] = []

      for (const participantId of participantIds) {
        if (
          generation !==
          tvParticipantRequestGenerationRef.current
        ) return

        if (
          room.localParticipant.identity !== participantId &&
          !room.remoteParticipants.has(participantId)
        ) {
          throw new Error(
            'A selected participant disconnected.'
          )
        }

        const response = await fetch(
          apiPath(
            'conferences/' +
            encodeURIComponent(roomId) +
            '/participant-tv-selection'
          ),
          {
            method: 'POST',
            credentials: 'same-origin',
            cache: 'no-store',
            headers: {
              'Content-Type': 'application/json',
              'csrf-token': csrf.csrfToken
            },
            body: JSON.stringify({
              broadcastSessionId: session,
              participantId
            })
          }
        )

        if (!response.ok) {
          throw new Error(
            'Participant authorization rejected.'
          )
        }

        const result = await response.json() as {
          status?: string
          authorized?: boolean
          roomId?: string
          broadcastSessionId?: string
          participantId?: string
        }

        if (
          result.status !== 'success' ||
          result.authorized !== true ||
          result.roomId !== roomId ||
          result.broadcastSessionId !== session ||
          result.participantId !== participantId
        ) {
          throw new Error(
            'Participant authorization not granted.'
          )
        }

        authorized.push(participantId)
      }

      if (
        generation !==
        tvParticipantRequestGenerationRef.current ||
        roomRef.current !== room ||
        broadcastControllerRef.current !== controller ||
        tvSwitchLockRef.current ||
        tvOnAir
      ) return

      for (const id of participantIds) {
        if (
          room.localParticipant.identity !== id &&
          !room.remoteParticipants.has(id)
        ) {
          throw new Error(
            'A selected participant disconnected.'
          )
        }
      }

      // Recheck authoritative TV state immediately before
      // changing the compositor output.
      const finalDirectorResponse = await fetch(
        apiPath('tv-director/state'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!finalDirectorResponse.ok) {
        throw new Error(
          'Final television state verification failed.'
        )
      }

      const finalDirector = await finalDirectorResponse.json() as {
        status?: string
        onAir?: string | null
      }

      if (
        finalDirector.status !== 'success' ||
        finalDirector.onAir !== null
      ) {
        throw new Error(
          'Television is live or its state is uncertain.'
        )
      }

      if (
        generation !==
          tvParticipantRequestGenerationRef.current ||
        roomRef.current !== room ||
        broadcastControllerRef.current !== controller ||
        currentTvSessionRef.current !== session ||
        tvSwitchLockRef.current ||
        tvOnAir
      ) {
        return
      }

      for (const id of participantIds) {
        if (
          room.localParticipant.identity !== id &&
          !room.remoteParticipants.has(id)
        ) {
          throw new Error(
            'A selected participant disconnected.'
          )
        }
      }

      const verified = controller.selectParticipantsForTv(
        { layout, participantIds },
        authorized
      )

      if (!verified) {
        throw new Error(
          'Unable to apply authorized television grid.'
        )
      }

      setTvLayout(layout)
      setSelectedTvParticipantIds([...participantIds])
      setSelectedTvParticipantId(participantIds[0])

      setTvParticipantSelectionMessage(
        'Authorized ' +
        participantIds.length +
        '-participant television preview. Not broadcasting.'
      )
    } catch (error) {
      if (
        generation ===
        tvParticipantRequestGenerationRef.current
      ) {
        setTvParticipantSelectionMessage(
          error instanceof Error
            ? error.message
            : 'Grid authorization failed.'
        )
      }
    } finally {
      if (
        generation ===
        tvParticipantRequestGenerationRef.current
      ) {
        setTvParticipantSelectionBusy(false)
      }
      tvSelectionLockRef.current = false
    }
  }

  async function authorizeParticipantForTv(
    participantId: string
  ) {
    // Never replace a participant during an active TV broadcast.
    if (tvOnAir || tvSwitchLockRef.current) {
      setTvParticipantSelectionMessage(
        'Stop the live broadcast before changing TV participants.'
      )
      return
    }

    if (tvSelectionLockRef.current) {
      setTvParticipantSelectionMessage(
        'Participant selection is already in progress.'
      )
      return
    }

    tvSelectionLockRef.current = true

    try {
    // Verify the authoritative development television state
    // before any operation that could disconnect the TV bridge.
    let directorStateResponse: Response

    try {
      directorStateResponse = await fetch(
        apiPath('tv-director/state'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )
    } catch {
      setTvParticipantSelectionMessage(
        'Unable to verify television state. Selection blocked.'
      )
      return
    }

    if (!directorStateResponse.ok) {
      setTvParticipantSelectionMessage(
        'Television state unavailable: HTTP ' +
        directorStateResponse.status +
        '. Selection blocked.'
      )
      return
    }

    let directorState: {
      status?: string
      onAir?: string | null
    }

    try {
      directorState = await directorStateResponse.json()
    } catch {
      setTvParticipantSelectionMessage(
        'Invalid television state. Selection blocked.'
      )
      return
    }

    if (
      directorState.status !== 'success' ||
      directorState.onAir !== null
    ) {
      setTvParticipantSelectionMessage(
        'Television is live or its state is uncertain. ' +
        'Participant selection blocked.'
      )
      return
    }

    // A new switch may have started during the asynchronous check.
    if (tvOnAir || tvSwitchLockRef.current) {
      setTvParticipantSelectionMessage(
        'Television switching is active. Selection blocked.'
      )
      return
    }

    const generation =
      ++tvParticipantRequestGenerationRef.current

    pendingTvParticipantIdRef.current = participantId

    // Preserve the existing compositor output and reporter bridge.
    // Do not disconnect WebSocket/WebRTC during participant selection.
    // The previous selection remains active until authorization succeeds.
    const controller = broadcastControllerRef.current

    if (
      !enableBroadcastPreparation ||
      !controller ||
      !roomId ||
      !broadcastSessionId ||
      !participantId ||
      !connected
    ) {
      setTvParticipantSelectionMessage(
        'Conference and TV session are required.'
      )
      return
    }

    setTvParticipantSelectionBusy(true)
    setTvParticipantSelectionMessage(
      'Verifying participant television consent...'
    )

    try {
      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        {
          credentials: 'same-origin',
          cache: 'no-store'
        }
      )

      if (!csrfResponse.ok) {
        throw new Error('Security token unavailable')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Security token missing')
      }

      const response = await fetch(
        apiPath(
          'conferences/' +
          encodeURIComponent(roomId) +
          '/participant-tv-selection'
        ),
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            broadcastSessionId,
            participantId
          })
        }
      )

      if (!response.ok) {
        throw new Error(
          'Participant authorization rejected: HTTP ' +
          response.status
        )
      }

      const result = await response.json() as {
        status?: string
        authorized?: boolean
        roomId?: string
        broadcastSessionId?: string
        participantId?: string
      }

      if (
        result.status !== 'success' ||
        result.authorized !== true ||
        result.roomId !== roomId ||
        result.broadcastSessionId !== broadcastSessionId ||
        result.participantId !== participantId
      ) {
        throw new Error('Participant authorization not granted')
      }

      if (
        generation !==
        tvParticipantRequestGenerationRef.current
      ) {
        return
      }

      const activeRoom = roomRef.current

      if (
        !activeRoom ||
        (
          activeRoom.localParticipant.identity !== participantId &&
          !activeRoom.remoteParticipants.has(participantId)
        )
      ) {
        throw new Error(
          'Participant is no longer connected to the conference.'
        )
      }

      const selected = controller.selectParticipantForTv(
        participantId,
        true
      )

      if (!selected) {
        throw new Error('Unable to select participant')
      }

      setSelectedTvParticipantId(participantId)
      setSelectedTvParticipantIds([participantId])
      setTvLayout('single')

      console.info(
        '[A4.25] Authorized compositor diagnostic',
        controller.stream.getVideoDiagnosticState()
      )

      setTvParticipantSelectionMessage(
        'Participant authorized for local TV preview. ' +
        'Not broadcasting.'
      )

      // Reuse the existing healthy reporter bridge.
      // Only initiate TV admission when no bridge is connected.
      if (
        !tvBridgeRef.current &&
        !tvConnectLockRef.current &&
        controller.isPrepared() &&
        tvConsent
      ) {
        void connectConferenceToTv()
      }
    } catch (error) {
      if (
        generation !==
        tvParticipantRequestGenerationRef.current
      ) {
        return
      }

      // Preserve the previously authorized preview selection.
      setTvParticipantSelectionMessage(
        error instanceof Error
          ? error.message
          : 'Participant authorization failed'
      )
    } finally {
      if (
        generation ===
        tvParticipantRequestGenerationRef.current
      ) {
        pendingTvParticipantIdRef.current = null
        setTvParticipantSelectionBusy(false)
      }
    }
    } finally {
      tvSelectionLockRef.current = false
    }
  }

  async function connectConferenceToTv() {
    const controller = broadcastControllerRef.current

    if (!controller || !controller.isPrepared()) {
      setMessage('Prepare the TV preview first.')
      return
    }

    if (!tvConsent) {
      setMessage('Authorize television broadcasting first.')
      return
    }

    /*
     * Participant-specific television authorization is not
     * yet connected to this frontend.
     *
     * Until authenticated selection and revocation enforcement
     * are implemented, an unselected conference stream must
     * never connect to the television bridge.
     */
    const selectedParticipantId =
      controller.stream.getSelectedParticipant()

    if (!selectedParticipantId || !broadcastSessionId) {
      setMessage(
        'TV connection blocked: select a participant with ' +
        'verified broadcast consent first.'
      )
      return
    }

    const cooldownRemaining = Math.max(
      0,
      Math.ceil(
        (tvAdmissionCooldownUntilRef.current - Date.now()) / 1000
      )
    )

    if (cooldownRemaining > 0) {
      setTvAdmissionCooldownSeconds(cooldownRemaining)
      setMessage(
        'TV admission temporarily rate-limited. Retry in ' +
        cooldownRemaining + ' seconds.'
      )
      return
    }

    if (tvConnectLockRef.current || tvBridgeRef.current) {
      setMessage('TV connection already established or connecting.')
      return
    }

    tvConnectLockRef.current = true
    setTvConnectBusy(true)
    const admissionGeneration =
      ++tvAdmissionGenerationRef.current

    try {
      const stream = controller.stream.getStream()

      if (!stream || !stream.active) {
        throw new Error('Conference TV media is not active')
      }

      const websocketUrl =
        import.meta.env.VITE_CONFERENCE_TV_WS_URL

      if (
        typeof websocketUrl !== 'string' ||
        !websocketUrl.startsWith('wss://')
      ) {
        throw new Error(
          'Development TV WebSocket URL is not configured'
        )
      }

      const csrfResponse = await fetch(
        apiPath('auth/csrf-token'),
        { credentials: 'include' }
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
          'conferences/' +
          encodeURIComponent(roomId) +
          '/tv-admission'
        ),
        {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            'csrf-token': csrf.csrfToken
          },
          body: JSON.stringify({
            broadcastSessionId,
            participantId: selectedParticipantId
          })
        }
      )

      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = response.headers.get('Retry-After')
          let seconds = 900

          if (retryAfter) {
            const numeric = Number(retryAfter.trim())

            if (Number.isFinite(numeric) && numeric >= 0) {
              seconds = Math.ceil(numeric)
            } else {
              const retryDate = Date.parse(retryAfter)

              if (Number.isFinite(retryDate)) {
                seconds = Math.max(
                  0,
                  Math.ceil((retryDate - Date.now()) / 1000)
                )
              }
            }
          }

          seconds = Math.max(1, seconds)
          tvAdmissionCooldownUntilRef.current =
            Math.max(
              tvAdmissionCooldownUntilRef.current,
              Date.now() + seconds * 1000
            )
          setTvAdmissionCooldownSeconds(seconds)

          throw new Error(
            'TV admission rate limit reached. Retry in ' +
            seconds + ' seconds.'
          )
        }

        const rejection = await response.json().catch(() => null) as {
          message?: string
        } | null

        throw new Error(
          response.status === 401
            ? 'TV admission requires authentication.'
            : response.status === 403
              ? 'TV admission not authorized. Verify session and participant consent.'
              : response.status >= 500
                ? 'TV admission service temporarily unavailable.'
                : rejection?.message ||
                  'TV admission rejected: HTTP ' + response.status
        )
      }

      const admission = await response.json() as {
        admissionToken?: string
      }

      if (!admission.admissionToken) {
        throw new Error('TV admission token missing')
      }

      if (
        admissionGeneration !== tvAdmissionGenerationRef.current ||
        broadcastControllerRef.current !== controller ||
        controller.stream.getSelectedParticipant() !==
          selectedParticipantId
      ) {
        throw new Error(
          'TV admission cancelled: participant authorization changed'
        )
      }

      const bridge = new ConferenceTvBridge()

      bridge.onStatusChange = (status, reporterId) => {
        if (
          tvBridgeRef.current !== bridge ||
          admissionGeneration !== tvAdmissionGenerationRef.current
        ) {
          return
        }

        const ready = status === 'ready' && Boolean(reporterId)
        setTvBridgeReady(ready)

        if (ready && reporterId) {
          setMessage(
            'TV connection ready. Reporter: ' + reporterId +
            '. Not yet on air.'
          )
          return
        }

        if (status === 'error' || status === 'disconnected') {
          if (tvBridgeRef.current === bridge) {
            tvBridgeRef.current = null
            setTvOnAir(false)
            setMessage(
              status === 'error'
                ? 'TV connection failed. Check the TV WebSocket.'
                : 'TV connection closed. Reconnect before broadcasting.'
            )
          }
        }
      }

      tvBridgeRef.current = bridge

      bridge.connect(
        websocketUrl,
        admission.admissionToken,
        'Bride City Connect V2 Conference',
        stream
      )

      setMessage('Connecting conference media to television...')
    } catch (error) {
      if (
        admissionGeneration === tvAdmissionGenerationRef.current
      ) {
        tvBridgeRef.current?.disconnect()
        tvBridgeRef.current = null
        setTvBridgeReady(false)
        setTvOnAir(false)

        setMessage(
          error instanceof Error
            ? error.message
            : 'Unable to connect conference to television.'
        )
      }
    } finally {
      if (
        admissionGeneration === tvAdmissionGenerationRef.current
      ) {
        tvConnectLockRef.current = false
        setTvConnectBusy(false)
      }
    }
  }

  async function prepareBroadcastPreview() {
    const controller = broadcastControllerRef.current
    const room = roomRef.current

    if (!enableBroadcastPreparation || !controller || !room) {
      setMessage('TV preview is unavailable.')
      return
    }

    try {
      const localCamera = localVideoRef.current

      if (localCamera && room.localParticipant.isCameraEnabled) {
        controller.stream.addVideo(
          room.localParticipant.identity + ':camera',
          localCamera
        )
      }

      const localMicrophone =
        room.localParticipant.getTrackPublication(
          Track.Source.Microphone
        )

      const microphoneTrack =
        localMicrophone?.audioTrack?.mediaStreamTrack

      if (
        room.localParticipant.isMicrophoneEnabled &&
        microphoneTrack
      ) {
        controller.stream.addAudio(
          room.localParticipant.identity + ':microphone',
          microphoneTrack
        )
      }

      const container = remoteContainerRef.current

      if (container) {
        for (const participant of room.remoteParticipants.values()) {
          for (const publication of participant.trackPublications.values()) {
            const track = publication.track
            if (!track || !publication.trackSid) continue

            const elementId =
              'remote-' +
              participant.identity.replace(/[^a-zA-Z0-9_-]/g, '_') +
              '-' + publication.trackSid

            const element = document.getElementById(elementId)

            if (
              track.kind === Track.Kind.Video &&
              element instanceof HTMLVideoElement
            ) {
              controller.adapter.addTrack(
                participant.identity,
                publication.trackSid,
                track,
                element
              )
            }

            if (track.kind === Track.Kind.Audio) {
              const mediaTrack = track.mediaStreamTrack

              if (mediaTrack) {
                controller.stream.addAudio(
                  participant.identity + ':' + publication.trackSid,
                  mediaTrack
                )
              }
            }
          }
        }
      }

      const stream = await controller.prepare()

      if (broadcastPreviewRef.current) {
        // Preview the actual conference compositor output.
        // TV transmission still requires backend authorization.
        broadcastPreviewRef.current.srcObject = stream
        await broadcastPreviewRef.current.play()
      }

      setBroadcastPrepared(true)
      setMessage('Local TV preview prepared. Not broadcasting.')
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'Unable to prepare TV preview.'
      )
    }
  }

  async function toggleMic() {
    const room = roomRef.current
    if (!room || !microphoneAllowed) return

    const next = !micEnabled
    try {
      await room.localParticipant.setMicrophoneEnabled(next)
    } catch (error) {
      setMessage(mediaErrorMessage(error, 'microphone'))
      return
    }

    const controller = broadcastControllerRef.current

    if (controller?.isPrepared()) {
      controller.stream.removeAudio(room.localParticipant.identity + ':microphone')

      if (next) {
        const publication = room.localParticipant.getTrackPublication(
          Track.Source.Microphone
        )
        const track = publication?.audioTrack?.mediaStreamTrack

        if (track) {
          controller.stream.addAudio(
            room.localParticipant.identity + ':microphone',
            track
          )
        }
      }
    }

    setMicEnabled(next)
    refreshParticipants(room)
  }

  async function toggleCamera() {
    const room = roomRef.current
    if (!room || !cameraAllowed || audioOnly) return

    const next = !cameraEnabled
    try {
      await room.localParticipant.setCameraEnabled(next)
    } catch (error) {
      setMessage(mediaErrorMessage(error, 'camera'))
      return
    }

    const controller = broadcastControllerRef.current

    if (controller?.isPrepared()) {
      controller.stream.removeVideo(room.localParticipant.identity + ':camera')

      if (next && localVideoRef.current) {
        const publication = room.localParticipant.getTrackPublication(
          Track.Source.Camera
        )

        if (publication?.videoTrack) {
          publication.videoTrack.attach(localVideoRef.current)
          controller.stream.addVideo(
            room.localParticipant.identity + ':camera',
            localVideoRef.current
          )
        }
      }
    }

    setCameraEnabled(next)
    refreshParticipants(room)
  }

  async function toggleScreenShare() {
    const room = roomRef.current
    if (!room || !screenShareAllowed) return

    const next = !screenShareEnabled
    try {
      await room.localParticipant.setScreenShareEnabled(next)
      setScreenShareEnabled(next)
      setMessage(
        next
          ? 'Screen sharing started.'
          : 'Screen sharing stopped.'
      )
    } catch (error) {
      setMessage(mediaErrorMessage(error, 'screen sharing'))
    }
  }

  async function leave() {
    invalidateTvParticipantSelection(
      'Conference left. TV selection cleared.'
    )

    const room = roomRef.current
    if (!room) return

    tvBridgeRef.current?.disconnect()
    tvBridgeRef.current = null

    await room.disconnect()
    roomRef.current = null

    const controller = broadcastControllerRef.current
    broadcastControllerRef.current = null
    if (controller) await controller.stop()
    setBroadcastPrepared(false)

    if (broadcastPreviewRef.current) {
      broadcastPreviewRef.current.pause()
      broadcastPreviewRef.current.srcObject = null
    }

    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null
    }

    if (remoteContainerRef.current) {
      remoteContainerRef.current.replaceChildren()
    }

    setParticipants([])
    onParticipantsChange?.([])
    setConnected(false)
    setMicEnabled(false)
    setCameraEnabled(false)
    setScreenShareEnabled(false)
    setAudioPlaybackBlocked(false)
    setMicrophoneAllowed(false)
    setCameraAllowed(false)
    setScreenShareAllowed(false)
    setMessage('Left conference')
  }

  useEffect(() => {
    return () => {
      ++tvAdmissionGenerationRef.current
      tvConnectLockRef.current = false
      ++tvParticipantRequestGenerationRef.current
      pendingTvParticipantIdRef.current = null
      broadcastControllerRef.current?.clearParticipantSelection()
      tvBridgeRef.current?.disconnect()
      tvBridgeRef.current = null

      const controller = broadcastControllerRef.current
      broadcastControllerRef.current = null
      if (controller) void controller.stop()
      void roomRef.current?.disconnect()
    }
  }, [])

  return (
    <section
      className="bcc-live-room"
      data-view-mode={viewMode}
      aria-label="Live conference room"
    >
      <div className="bcc-live-room-heading">
        <div>
          <h2>Live Conference Room</h2>
          <p role="status">{message}</p>
        </div>
        <div
          className="bcc-view-controls"
          id="bcc-view-controls"
          role="group"
          aria-label="Video view"
          tabIndex={-1}
        >
          {(['speaker', 'gallery', 'presentation'] as const).map(mode => (
            <button
              type="button"
              key={mode}
              className={viewMode === mode ? 'is-active' : ''}
              aria-pressed={
                mode === 'presentation'
                  ? hasPresentationTrack && viewMode === mode
                  : viewMode === mode
              }
              onClick={() => setViewMode(mode)}
              disabled={mode === 'presentation' && !hasPresentationTrack}
              title={
                mode === 'presentation'
                  ? 'Presentation view; available when a screen is shared'
                  : `${mode[0].toUpperCase()}${mode.slice(1)} view`
              }
            >
              {mode === 'speaker' ? 'Speaker' : mode === 'gallery' ? 'Gallery' : 'Presentation'}
            </button>
          ))}
        </div>
      </div>

      <div className="bcc-live-stage">
        <div className={screenShareEnabled ? 'has-local-screen-share' : ''}>
          <h3>{screenShareEnabled ? 'Your Shared Screen' : 'Your Camera'}</h3>
          <video
            ref={localVideoRef}
            className="bcc-local-camera"
            autoPlay
            muted
            playsInline
            hidden={screenShareEnabled}
          />
          <video
            ref={localScreenShareRef}
            className="bcc-local-screen-share"
            autoPlay
            muted
            playsInline
            hidden={!screenShareEnabled}
          />
        </div>

        <div>
          <h3>Remote Participants</h3>
          <div
            ref={remoteContainerRef}
            onClick={event => {
              if (
                !enableBroadcastPreparation ||
                !connected ||
                tvOnAir ||
                tvSwitchLockRef.current ||
                tvSelectionLockRef.current
              ) return

              const target = event.target as HTMLElement
              const tile = target.closest(
                '.bcc-remote-participant-tile'
              )

              if (!tile) return

              const id = tile.getAttribute('data-participant')

              if (
                id &&
                tvEligibleParticipantIds.includes(id) &&
                participants.some(p => p.identity === id)
              ) {
                void authorizeParticipantForTv(id)
              }
            }}
            onKeyDown={event => {
              if (
                event.key !== 'Enter' &&
                event.key !== ' '
              ) return

              const target = event.target as HTMLElement

              if (!target.classList.contains(
                'bcc-remote-participant-tile'
              )) return

              const id = target.getAttribute('data-participant')

              if (
                enableBroadcastPreparation &&
                connected &&
                !tvOnAir &&
                !tvSwitchLockRef.current &&
                !tvSelectionLockRef.current &&
                id &&
                tvEligibleParticipantIds.includes(id) &&
                participants.some(p => p.identity === id)
              ) {
                event.preventDefault()
                void authorizeParticipantForTv(id)
              }
            }}
          />
        </div>
      </div>

      {enableBroadcastPreparation && (
        <section aria-label="Local TV preview">
          <h3>TV Director Preview — Local Only</h3>
          <video
            ref={broadcastPreviewRef}
            autoPlay
            muted
            playsInline
            style={{
              width: '100%',
              maxWidth: '960px',
              aspectRatio: '16 / 9',
              objectFit: 'contain',
              background: '#101827',
              borderRadius: '8px',
            }}
          />
          <p>
            {broadcastPrepared
              ? 'Conference media prepared locally. Not broadcasting.'
              : 'Join the conference and select Prepare TV Preview.'}
          </p>
        </section>
      )}

      <div className="bcc-control-dock">
        <div className="bcc-live-toolbar" role="group" aria-label="Conference controls">
          {!connected && (
            <button
              className="bcc-toolbar-action bcc-toolbar-primary"
              type="button"
              onClick={() => void connect()}
              disabled={connecting || !roomId}
              title={connecting ? 'Connecting to conference' : 'Join conference'}
            >
              <StudioIcon name="join" />
              <span>{connecting ? 'Joining' : 'Join'}</span>
            </button>
          )}
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() => void toggleMic()}
            disabled={!connected || !microphoneAllowed}
            aria-pressed={micEnabled}
            title={micEnabled ? 'Mute microphone' : 'Unmute microphone'}
          >
            <StudioIcon name={micEnabled ? 'microphone' : 'microphone-muted'} />
            <span>Audio</span>
            <span className="bcc-toolbar-state">{micEnabled ? 'On' : 'Off'}</span>
          </button>
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() => void toggleCamera()}
            disabled={!connected || !cameraAllowed || audioOnly}
            aria-pressed={cameraEnabled}
            title={
              audioOnly
                ? 'Turn off audio-only mode to enable video'
                : cameraEnabled
                  ? 'Turn camera off'
                  : 'Turn camera on'
            }
          >
            <StudioIcon name={cameraEnabled ? 'camera' : 'camera-muted'} />
            <span>Video</span>
            <span className="bcc-toolbar-state">{cameraEnabled ? 'On' : 'Off'}</span>
          </button>
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('bcc-toggle-panel', { detail: 'participants' })
              )
            }
            aria-label="Open or close participants panel"
            title="Participants"
          >
            <StudioIcon name="participants" />
            <span>Participants</span>
          </button>
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('bcc-toggle-panel', { detail: 'chat' })
              )
            }
            aria-label="Open or close discussion panel"
            title="Chat"
          >
            <StudioIcon name="chat" />
            <span>Chat</span>
          </button>
          {screenShareAllowed && (
            <button
              className="bcc-toolbar-action"
              type="button"
              onClick={() => void toggleScreenShare()}
              disabled={!connected}
              aria-pressed={screenShareEnabled}
              title={screenShareEnabled ? 'Stop sharing your screen' : 'Share your screen'}
            >
              <StudioIcon name="share" />
              <span>Share</span>
            </button>
          )}
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() => {
              const controls = document.getElementById('bcc-view-controls')
              controls?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              controls?.querySelector<HTMLButtonElement>('.is-active')?.focus()
            }}
            title="Go to speaker, gallery and presentation view controls"
          >
            <StudioIcon name="view" />
            <span>View</span>
          </button>
          <button
            className="bcc-toolbar-action"
            type="button"
            onClick={() => {
              if (!connected) {
                window.dispatchEvent(
                  new CustomEvent('bcc-toggle-panel', { detail: 'details' })
                )
              } else {
                setMoreMenuOpen(previous => !previous)
              }
            }}
            aria-expanded={connected ? moreMenuOpen : detailsPanelOpen}
            aria-controls={
              connected ? 'bcc-toolbar-more' : 'conference-programme-details'
            }
            title="More conference options"
          >
            <StudioIcon name="more" />
            <span>More</span>
          </button>
          <button
            className="bcc-toolbar-action bcc-toolbar-danger"
            type="button"
            onClick={() => void leave()}
            disabled={!connected}
            title="Leave conference"
          >
            <StudioIcon name="leave" />
            <span>End / Leave</span>
          </button>
        </div>

        {connected && (
          <>
            {moreMenuOpen && (
              <div className="bcc-toolbar-more" id="bcc-toolbar-more">
              <div className="bcc-toolbar-more-actions">
                <button
                  className="bcc-toolbar-action"
                  type="button"
                  aria-pressed={audioOnly}
                  disabled={connecting}
                  onClick={() => void toggleAudioOnly()}
                  title="Use audio without sending camera video"
                >
                  <span aria-hidden="true">◉</span>
                  <span>Audio-only: {audioOnly ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false)
                    window.dispatchEvent(
                      new CustomEvent('bcc-toggle-panel', { detail: 'details' })
                    )
                  }}
                >
                  Programme details
                </button>
                {audioPlaybackBlocked && (
                  <button
                    className="bcc-toolbar-action"
                    type="button"
                    onClick={() => void enableAudioPlayback()}
                  >
                    <span aria-hidden="true">◉</span>
                    <span>Enable Audio</span>
                  </button>
                )}
            {enableBroadcastPreparation && (
              <button
                type="button"
                onClick={() => void prepareBroadcastPreview()}
                disabled={broadcastPrepared}
              >
                {broadcastPrepared
                  ? 'TV Preview Prepared'
                  : 'Prepare TV Preview'}
              </button>
            )}
                <div
              className="bcc-tv-consent-panel"
                  role="region"
                  aria-label="My Television Participation Consent"
                >
                  <strong>MY TELEVISION PARTICIPATION CONSENT</strong>
                  <p>
                    Consent applies only to the selected conference
                    television session. Granting consent does not
                    start broadcasting.
                  </p>
                  <p>
                    {broadcastSessionId
                      ? 'Prepared TV session available.'
                      : 'No prepared TV session is available.'}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void updateParticipantTvConsent(true)
                    }
                    disabled={
                      !connected ||
                      !broadcastSessionId ||
                      participantTvConsentBusy ||
                      participantTvConsent !== false
                    }
                  >
                    GRANT MY TV CONSENT
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void updateParticipantTvConsent(false)
                    }
                    disabled={
                      !connected ||
                      !broadcastSessionId ||
                      participantTvConsentBusy ||
                      participantTvConsent === false
                    }
                  >
                    WITHDRAW MY TV CONSENT
                  </button>
                  <p role="status">
                    {participantTvConsentMessage}
                  </p>
                </div>

            {enableBroadcastPreparation && (
              <>
                <div
                  className="bcc-tv-reporter-station"
                  role="region"
                  aria-label="Field Reporter Station"
                >
                  <div
                    className="bcc-tv-selection-panel"
                    role="region"
                    aria-label="Television Participant Selection"
                  >
                    <h4>SELECT PARTICIPANT FOR TELEVISION</h4>
                    <div
                      role="group"
                      aria-label="Television layout"
                      style={{ marginBottom: '12px' }}
                    >
                      <label htmlFor="bcc-tv-layout">
                        Television layout
                      </label>
                      <select
                        id="bcc-tv-layout"
                        value={draftTvLayout}
                        disabled={tvOnAir || tvParticipantSelectionBusy}
                        onChange={event => {
                          const next = event.target.value as BroadcastSceneLayout
                          setDraftTvLayout(next)
                          setDraftTvParticipantIds(
                            current => current.slice(
                              0,
                              next === 'single'
                                ? 1
                                : next === 'grid-2'
                                  ? 2
                                  : next === 'grid-3'
                                    ? 3
                                    : next === 'grid-4' ||
                                        next === 'speaker'
                                      ? 4
                                      : next === 'grid-6'
                                        ? 6
                                        : 2
                            )
                          )
                        }}
                      >
                        <option value="single">Single</option>
                        <option value="grid-2">Grid 2</option>
                        <option value="grid-3">Grid 3</option>
                        <option value="grid-4">Grid 4</option>
                        <option value="grid-6">Grid 6</option>
                        <option value="speaker">Speaker focused</option>
                        <option value="picture-in-picture">Picture in picture</option>
                      </select>
                    </div>
                    <p>
                      Selection requires verified consent for
                      the prepared television session.
                    </p>
                    <button
                      type="button"
                      disabled={tvOnAir || tvParticipantSelectionBusy}
                      onClick={() => {
                        const limit =
                          draftTvLayout === 'single'
                            ? 1
                            : draftTvLayout === 'grid-2'
                              ? 2
                              : draftTvLayout === 'grid-3'
                                ? 3
                                : draftTvLayout === 'grid-4' ||
                                    draftTvLayout === 'speaker'
                                  ? 4
                                  : draftTvLayout === 'grid-6'
                                    ? 6
                                    : 2
                        setDraftTvParticipantIds(
                          tvEligibleParticipantIds.slice(0, limit)
                        )
                      }}
                    >
                      Select all eligible (layout limit)
                    </button>
                    <div
                      role="group"
                      aria-label="Scene crop and zoom"
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                        gap: '10px',
                        margin: '12px 0'
                      }}
                    >
                      <label>
                        Scene zoom
                        <input
                          type="range"
                          min={100}
                          max={300}
                          value={Math.round(tvSceneZoom * 100)}
                          onChange={event => {
                            const zoom =
                              Number(event.target.value) / 100
                            setTvSceneZoom(zoom)
                            broadcastControllerRef.current?.stream.setSceneTransform({
                              zoom,
                              cropX: tvSceneCropX,
                              cropY: tvSceneCropY,
                              aspectRatio: tvSceneAspect
                            })
                          }}
                        />
                      </label>
                      <label>
                        Horizontal crop
                        <input
                          type="range"
                          min={-100}
                          max={100}
                          value={Math.round(tvSceneCropX * 100)}
                          onChange={event => {
                            const cropX =
                              Number(event.target.value) / 100
                            setTvSceneCropX(cropX)
                            broadcastControllerRef.current?.stream.setSceneTransform({
                              zoom: tvSceneZoom,
                              cropX,
                              cropY: tvSceneCropY,
                              aspectRatio: tvSceneAspect
                            })
                          }}
                        />
                      </label>
                      <label>
                        Vertical crop
                        <input
                          type="range"
                          min={-100}
                          max={100}
                          value={Math.round(tvSceneCropY * 100)}
                          onChange={event => {
                            const cropY =
                              Number(event.target.value) / 100
                            setTvSceneCropY(cropY)
                            broadcastControllerRef.current?.stream.setSceneTransform({
                              zoom: tvSceneZoom,
                              cropX: tvSceneCropX,
                              cropY,
                              aspectRatio: tvSceneAspect
                            })
                          }}
                        />
                      </label>
                      <label>
                        Aspect ratio
                        <select
                          value={tvSceneAspect}
                          onChange={event => {
                            const aspectRatio =
                              event.target.value as '16:9' | '4:3' | '1:1'
                            setTvSceneAspect(aspectRatio)
                            broadcastControllerRef.current?.stream.setSceneTransform({
                              zoom: tvSceneZoom,
                              cropX: tvSceneCropX,
                              cropY: tvSceneCropY,
                              aspectRatio
                            })
                          }}
                        >
                          <option value="16:9">16:9</option>
                          <option value="4:3">4:3</option>
                          <option value="1:1">1:1</option>
                        </select>
                      </label>
                    </div>

                    <div
                      role="group"
                      aria-label="Television grid participants"
                      style={{ marginBottom: '12px' }}
                    >
                      <p>
                        Choose participants for the selected
                        television layout.
                      </p>

                      {[
                        roomRef.current?.localParticipant.identity,
                        ...participants.map(p => p.identity)
                      ]
                        .filter((id): id is string => Boolean(id))
                        .filter(id =>
                          tvEligibleParticipantIds.includes(id)
                        )
                        .map(id => {
                          const remote = participants.find(
                            p => p.identity === id
                          )

                          const name =
                            remote?.name ||
                            roomRef.current
                              ?.localParticipant.name ||
                            id

                          const checked =
                            draftTvParticipantIds.includes(id)

                          const limit =
                            draftTvLayout === 'single'
                              ? 1
                              : draftTvLayout === 'grid-2'
                                ? 2
                                : draftTvLayout === 'grid-3'
                                  ? 3
                                  : draftTvLayout === 'grid-4' ||
                                      draftTvLayout === 'speaker'
                                    ? 4
                                    : draftTvLayout === 'grid-6'
                                      ? 6
                                      : 2

                          return (
                            <label
                              key={id}
                              style={{
                                display: 'block',
                                marginBottom: '6px'
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={
                                  tvOnAir ||
                                  tvParticipantSelectionBusy ||
                                  tvSelectionLockRef.current
                                }
                                onChange={event => {
                                  if (event.target.checked) {
                                    setDraftTvParticipantIds(
                                      current =>
                                        current.includes(id) ||
                                        current.length >= limit
                                          ? current
                                          : [...current, id]
                                    )
                                  } else {
                                    setDraftTvParticipantIds(
                                      current =>
                                        current.filter(
                                          value => value !== id
                                        )
                                    )
                                  }
                                }}
                              />
                              {' '}
                              {name}
                              <input
                                type="range"
                                aria-label={`Audio volume for ${name}`}
                                min={0}
                                max={100}
                                value={Math.round(
                                  (tvParticipantVolumes[id] ?? 1) * 100
                                )}
                                disabled={
                                  tvOnAir ||
                                  tvParticipantSelectionBusy
                                }
                                onChange={event => {
                                  const volume =
                                    Number(event.target.value) / 100
                                  setTvParticipantVolumes(previous => ({
                                    ...previous,
                                    [id]: volume
                                  }))
                                  broadcastControllerRef.current
                                    ?.stream.setVolume(id, volume)
                                }}
                              />
                            </label>
                          )
                        })}

                      <p role="status">
                        Applied: {tvLayout} (
                        {selectedTvParticipantIds.length} participants).
                        Proposed: {draftTvLayout} (
                        {draftTvParticipantIds.length} participants).
                      </p>

                      <button
                        type="button"
                        disabled={
                          tvOnAir ||
                          tvParticipantSelectionBusy ||
                          !broadcastSessionId ||
                          draftTvParticipantIds.length === 0
                        }
                        onClick={() => {
                          void authorizeTvGrid(
                            draftTvLayout,
                            [...draftTvParticipantIds]
                          )
                        }}
                      >
                        Apply TV Grid
                      </button>
                    </div>
                    <select
                      aria-label="Select television participant"
                      value={selectedTvParticipantId}
                      disabled={
                        tvParticipantSelectionBusy ||
                        !broadcastSessionId
                      }
                      onChange={event => {
                        const id = event.target.value

                        // Selection changes must pass through the
                        // server-verified pre-live authorization guard.
                        if (id) {
                          void authorizeParticipantForTv(id)
                        } else {
                          setTvParticipantSelectionMessage(
                            'Select an eligible participant to change TV preview.'
                          )
                        }
                      }}
                    >
                      <option value="">Choose participant</option>
                      {connected &&
                        roomRef.current?.localParticipant.identity && (
                          <option
                            value={roomRef.current.localParticipant.identity}
                          >
                            {roomRef.current.localParticipant.name ||
                              'You (local participant)'}
                          </option>
                        )}
                      {participants.map(participant => (
                        <option
                          key={participant.identity}
                          value={participant.identity}
                        >
                          {participant.name}
                        </option>
                      ))}
                    </select>
                    <p role="status">
                      {tvParticipantSelectionMessage}
                    </p>

                    {enableBroadcastPreparation &&
                      broadcastSessionId && (
                        <div aria-label="TV eligible participants">
                          <h4>TV-ELIGIBLE PARTICIPANTS</h4>

                          {tvEligibilityMessage ? (
                            <p role="status">
                              {tvEligibilityMessage}
                            </p>
                          ) : tvEligibleParticipantIds.length === 0 ? (
                            <p>
                              No consent-eligible participants discovered.
                            </p>
                          ) : (
                            <ul>
                              {tvEligibleParticipantIds.map(id => {
                                const remote = participants.find(
                                  participant =>
                                    participant.identity === id
                                )

                                const local =
                                  connected &&
                                  roomRef.current
                                    ?.localParticipant.identity === id

                                const participantName =
                                  remote?.name ||
                                  (local
                                    ? roomRef.current
                                        ?.localParticipant.name ||
                                      'You'
                                    : id)

                                return (
                                  <li key={id}>
                                    {participantName}
                                    {' — '}
                                    {remote || local
                                      ? 'CONNECTED / CONSENT ELIGIBLE'
                                      : 'NOT CONNECTED'}
                                  </li>
                                )
                              })}
                            </ul>
                          )}
                        </div>
                      )}
                  </div>
                  <h3>FIELD REPORTER STATION</h3>
                  <p>
                    Conference media is the television reporter source.
                    No additional camera or microphone is required.
                  </p>
                  <p role="status">
                    Reporter connection: {tvBridgeReady
                      ? 'READY FOR DIRECTOR'
                      : tvConnectBusy
                        ? 'CONNECTING'
                        : 'NOT CONNECTED'}
                  </p>
                  <p>
                    Transmission: {tvOnAir
                      ? 'ON AIR'
                      : 'OFF AIR'}
                  </p>
                  <p
                    role="status"
                    aria-live="polite"
                    style={{
                      padding: '8px',
                      borderRadius: '6px',
                      background: '#1e293b',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    TV connection message: {message}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void updateTvConsent(true)}
                  disabled={!roomId || tvConsentBusy || tvConsent}
                >
                  Authorize TV Broadcast
                </button>
                <button
                  type="button"
                  onClick={() => void updateTvConsent(false)}
                  disabled={!roomId || tvConsentBusy || !tvConsent}
                >
                  Withdraw TV Authorization
                </button>
                <span role="status">{tvConsentMessage}</span>
                <button
                  type="button"
                  onClick={() => void connectConferenceToTv()}
                  disabled={
                    !connected ||
                    !broadcastPrepared ||
                    !tvConsent ||
                    tvConsentBusy ||
                    tvConnectBusy ||
                    tvAdmissionCooldownSeconds > 0 ||
                    Boolean(tvBridgeRef.current)
                  }
                >
                  {tvConnectBusy
                    ? 'CONNECTING TV...'
                    : tvAdmissionCooldownSeconds > 0
                      ? 'RETRY IN ' + tvAdmissionCooldownSeconds + 's'
                      : 'CONNECT TV'}
                </button>
                <button
                  type="button"
                  onClick={() => void switchConferenceTv('take-live')}
                  disabled={
                    !connected ||
                    !broadcastPrepared ||
                    !tvConsent ||
                    !tvBridgeReady ||
                    tvSwitchBusy ||
                    tvOnAir
                  }
                >
                  TAKE LIVE
                </button>
                <button
                  type="button"
                  onClick={() => void switchConferenceTv('stop-live')}
                  disabled={
                    !connected ||
                    !tvConsent ||
                    !tvBridgeReady ||
                    tvSwitchBusy ||
                    !tvOnAir
                  }
                >
                  STOP LIVE
                </button>
              </>
            )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <ConferenceGroupMessagePanel
        roomId={roomId}
        enabled={connected}
      />
      <ConferenceInteractionPanel
        roomId={roomId}
        enabled={connected}
      />

      <p>Connected participants: {participants.length + (connected ? 1 : 0)}</p>
      <ul>
        {participants.map(p => (
          <li key={p.identity}>
            <ParticipantStatus participant={p.participant} />
          </li>
        ))}
      </ul>
    </section>
  )
}
