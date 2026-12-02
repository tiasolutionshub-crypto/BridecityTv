import { getSignallingReconnectDelay } from './reconnect.ts'

type Signal = {
  type: string
  id?: string
  role?: string
  from?: string
  onAir?: string | null
  transitionId?: string
  fromReporterId?: string
  toReporterId?: string
  data?: RTCSessionDescriptionInit | RTCIceCandidateInit
}

export { getSignallingReconnectDelay as getProgrammeOutputReconnectDelay }

export class ProgrammeOutputReceiver {
  private socket: WebSocket | null = null
  private peer: RTCPeerConnection | null = null
  private reporterId: string | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private generation = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private shouldReconnect = false
  private webSocketUrl: string | null = null

  private pendingPeer: RTCPeerConnection | null = null
  private pendingReporterId: string | null = null
  private pendingIceQueue: RTCIceCandidateInit[] = []
  private pendingStream: MediaStream | null = null
  private pendingDecoder: HTMLVideoElement | null = null
  private pendingFrameReady = false
  private pendingFrameCallbackId: number | null = null
  private pendingTransitionId: string | null = null
  private pendingFromReporterId: string | null = null
  private readinessSent = false

  onStream?: (stream: MediaStream | null) => void
  onStatus?: (status: string) => void

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message))
    }
  }

  private closePeer(clearDisplayedStream = true): void {
    this.peer?.close()
    this.peer = null
    this.pendingIce = []

    if (clearDisplayedStream) {
      this.onStream?.(null)
    }
  }

  private releasePendingDecoder(): void {
    const decoder = this.pendingDecoder

    if (
      decoder &&
      this.pendingFrameCallbackId !== null &&
      typeof decoder.cancelVideoFrameCallback === 'function'
    ) {
      decoder.cancelVideoFrameCallback(this.pendingFrameCallbackId)
    }

    if (decoder) {
      decoder.pause()
      decoder.srcObject = null
    }

    this.pendingDecoder = null
    this.pendingFrameCallbackId = null
    this.pendingFrameReady = false
  }

  private beginPendingFrameVerification(
    peer: RTCPeerConnection,
    stream: MediaStream
  ): void {
    if (this.pendingPeer !== peer || this.pendingDecoder) return

    const track = stream.getVideoTracks().find(
      candidate => candidate.readyState === 'live'
    )

    if (!track) return

    const decoder = document.createElement('video')

    decoder.muted = true
    decoder.autoplay = true
    decoder.playsInline = true
    decoder.srcObject = stream

    this.pendingDecoder = decoder
    this.pendingFrameReady = false

    track.addEventListener('ended', () => {
      if (this.pendingDecoder === decoder) {
        this.pendingFrameReady = false
      }
    }, { once: true })

    track.addEventListener('mute', () => {
      if (this.pendingDecoder === decoder) {
        this.pendingFrameReady = false
      }
    })

    if (typeof decoder.requestVideoFrameCallback !== 'function') {
      this.onStatus?.('Pending frame verification unavailable')
      return
    }

    this.pendingFrameCallbackId =
      decoder.requestVideoFrameCallback((_now, metadata) => {
        this.pendingFrameCallbackId = null

        if (
          this.pendingPeer !== peer ||
          this.pendingDecoder !== decoder
        ) return

        if (
          metadata.presentedFrames > 0 &&
          decoder.videoWidth > 0 &&
          decoder.videoHeight > 0 &&
          track.readyState === 'live' &&
          !track.muted
        ) {
          this.pendingFrameReady = true
          this.onStatus?.('Pending reporter video frame decoded')

          if (
            !this.readinessSent &&
            this.pendingTransitionId &&
            this.pendingFromReporterId === this.reporterId &&
            this.pendingReporterId &&
            this.pendingPeer === peer &&
            this.pendingDecoder === decoder &&
            this.socket?.readyState === WebSocket.OPEN
          ) {
            this.readinessSent = true

            this.send({
              type: 'conference-transition-ready',
              transitionId: this.pendingTransitionId,
              fromReporterId: this.pendingFromReporterId,
              toReporterId: this.pendingReporterId
            })

            this.onStatus?.(
              'Pending reporter readiness acknowledgement sent'
            )
          }
        }
      })

    void decoder.play().catch(() => {
      if (this.pendingDecoder === decoder) {
        this.pendingFrameReady = false
        this.onStatus?.('Pending reporter decoder playback failed')
      }
    })
  }

  private closePendingPeer(): void {
    this.releasePendingDecoder()
    this.pendingPeer?.close()
    this.pendingPeer = null
    this.pendingReporterId = null
    this.pendingIceQueue = []
    this.pendingStream = null
    this.pendingTransitionId = null
    this.pendingFromReporterId = null
    this.readinessSent = false
  }

  private promotePendingPeer(reporterId: string): boolean {
    if (
      !this.pendingPeer ||
      this.pendingReporterId !== reporterId ||
      !this.pendingStream ||
        !this.pendingFrameReady ||
      !this.pendingStream.getVideoTracks().some(
        track => track.readyState === 'live' && !track.muted
      )
    ) {
      return false
    }

    const nextPeer = this.pendingPeer
    const nextStream = this.pendingStream
    const nextIce = this.pendingIceQueue

    this.releasePendingDecoder()

    this.pendingPeer = null
    this.pendingReporterId = null
    this.pendingStream = null
    this.pendingIceQueue = []

    this.closePeer(false)

    this.peer = nextPeer
    this.reporterId = reporterId
    this.pendingIce = nextIce

    this.onStream?.(nextStream)
    this.onStatus?.('ON AIR — Programme Output receiving media')

    return true
  }

  private async startPendingReceiver(
    reporterId: string,
    transitionId: string,
    fromReporterId: string
  ): Promise<void> {
    if (!reporterId || reporterId === this.reporterId) return

    this.closePendingPeer()

    const peer = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
    })

    this.pendingPeer = peer
    this.pendingReporterId = reporterId
    this.pendingTransitionId = transitionId
    this.pendingFromReporterId = fromReporterId
    this.readinessSent = false

    const stream = new MediaStream()

    peer.ontrack = event => {
      if (
        this.pendingPeer !== peer ||
        this.pendingReporterId !== reporterId
      ) return

      if (!stream.getTracks().includes(event.track)) {
        stream.addTrack(event.track)
      }

      this.pendingStream = stream
        this.beginPendingFrameVerification(peer, stream)
    }

    peer.onicecandidate = event => {
      if (this.pendingPeer !== peer || !event.candidate) return

      this.send({
        type: 'ice',
        to: reporterId,
        data: event.candidate.toJSON()
      })
    }

    peer.addTransceiver('video', { direction: 'recvonly' })
    peer.addTransceiver('audio', { direction: 'recvonly' })

    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)

    if (this.pendingPeer !== peer) return

    this.send({
      type: 'offer',
      to: reporterId,
      data: peer.localDescription
    })
  }

  preparePendingReporter(
    reporterId: string,
    transitionId: string,
    fromReporterId: string
  ): void {
    if (
      !reporterId ||
      !transitionId ||
      !fromReporterId ||
      fromReporterId !== this.reporterId ||
      reporterId === this.reporterId ||
      this.socket?.readyState !== WebSocket.OPEN
    ) return

    void this.startPendingReceiver(
      reporterId,
      transitionId,
      fromReporterId
    ).catch(() => {
      if (this.pendingReporterId === reporterId) {
        this.closePendingPeer()
      }

      this.onStatus?.('Pending reporter connection failed')
    })
  }

  connect(url?: string): void {
    if (this.socket) return

    this.webSocketUrl =
      url ?? this.webSocketUrl ?? import.meta.env.VITE_CONFERENCE_TV_WS_URL

    if (
      typeof this.webSocketUrl !== 'string' ||
      !this.webSocketUrl.startsWith('wss://')
    ) {
      throw new Error('Development TV WebSocket not configured')
    }

    this.shouldReconnect = true
    this.openSocket()
  }

  private openSocket(): void {
    if (!this.shouldReconnect || this.socket || !this.webSocketUrl) return

    const generation = ++this.generation
    this.onStatus?.('Connecting Programme Output monitor...')

    const socket = new WebSocket(this.webSocketUrl)
    this.socket = socket

    socket.onopen = () => {
      if (generation !== this.generation) return

      this.send({
        type: 'join',
        role: 'viewer',
        name: 'Development Programme Output Monitor'
      })
    }

    socket.onmessage = event => {
      if (generation !== this.generation) return

      let message: Signal

      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }

      if (message.type === 'joined' && message.role === 'viewer') {
        this.reconnectAttempts = 0
        this.onStatus?.('Output monitor connected. Awaiting transmission.')
      }

      if (message.type === 'conference-transition-prepare') {
        const transitionId = message.transitionId
        const fromReporterId = message.fromReporterId
        const toReporterId = message.toReporterId

        if (
          typeof transitionId === 'string' &&
          transitionId.length > 0 &&
          typeof fromReporterId === 'string' &&
          fromReporterId.length > 0 &&
          typeof toReporterId === 'string' &&
          toReporterId.length > 0 &&
          fromReporterId !== toReporterId &&
          fromReporterId === this.reporterId &&
          this.peer !== null &&
          this.socket?.readyState === WebSocket.OPEN
        ) {
          this.preparePendingReporter(
            toReporterId,
            transitionId,
            fromReporterId
          )
        }

        return
      }

      if (message.type === 'state') {
        const selected = message.onAir ?? null

        if (selected !== this.reporterId) {
          if (!selected) {
            this.reporterId = null
            this.closePendingPeer()
            this.closePeer()
            this.onStatus?.('OFF AIR — No programme transmission')
          } else if (this.promotePendingPeer(selected)) {
            this.onStatus?.('ON AIR — Prepared reporter promoted')
          } else if (this.peer && this.reporterId) {
            // Fail closed: never replace an active peer with an
            // unverified reporter. The authorized transition
            // protocol must prepare and verify the replacement.
            this.onStatus?.(
              'Reporter transition awaiting verified video'
            )
          } else {
            // Initial tune-in only: no active reporter to preserve.
            this.closePendingPeer()
            this.reporterId = selected

            void this.startReceiver(selected).catch(error => {
              this.onStatus?.(
                error instanceof Error
                  ? error.message
                  : 'Programme Output connection failed'
              )

              this.closePeer()
              this.reporterId = null
            })
          }
        }
      }

        if (
          message.type === 'answer' &&
          message.from === this.pendingReporterId &&
          message.data &&
          this.pendingPeer
        ) {
          const peer = this.pendingPeer

          void peer.setRemoteDescription(
            message.data as RTCSessionDescriptionInit
          ).then(async () => {
            if (this.pendingPeer !== peer) return

            const candidates = this.pendingIceQueue.splice(0)

            for (const candidate of candidates) {
              if (this.pendingPeer !== peer) return
              await peer.addIceCandidate(candidate)
            }
          }).catch(() => {
            if (this.pendingPeer === peer) {
              this.closePendingPeer()
            }
          })

          return
        }

        if (
          message.type === 'ice' &&
          message.from === this.pendingReporterId &&
          message.data &&
          this.pendingPeer
        ) {
          const peer = this.pendingPeer
          const candidate = message.data as RTCIceCandidateInit

          if (peer.remoteDescription) {
            void peer.addIceCandidate(candidate).catch(() => {})
          } else {
            this.pendingIceQueue.push(candidate)
          }

          return
        }

      if (
        message.type === 'answer' &&
        message.from === this.reporterId &&
        message.data &&
        this.peer
      ) {
        const peer = this.peer

        void peer.setRemoteDescription(
          message.data as RTCSessionDescriptionInit
        ).then(async () => {
          if (this.peer !== peer) return

          for (const candidate of this.pendingIce) {
            await peer.addIceCandidate(candidate)
          }

          this.pendingIce = []
        }).catch(() => {
          this.onStatus?.('Programme Output negotiation failed')
        })
      }

      if (
        message.type === 'ice' &&
        message.from === this.reporterId &&
        message.data
      ) {
        const candidate = message.data as RTCIceCandidateInit

        if (this.peer?.remoteDescription) {
          void this.peer.addIceCandidate(candidate).catch(() => {})
        } else {
          this.pendingIce.push(candidate)
        }
      }

      if (message.type === 'error') {
        this.onStatus?.('Programme Output signalling rejected')
        this.disconnect()
      }
    }

    socket.onclose = () => {
      if (this.socket === socket) {
        this.socket = null
        ++this.generation
        this.reporterId = null
        this.closePendingPeer()
        this.closePeer()
        this.onStatus?.(
          'OFF AIR — Programme Output interrupted; reconnecting'
        )
        this.scheduleReconnect()
      }
    }

    socket.onerror = () => {
      this.onStatus?.('Programme Output WebSocket error')
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.reconnectTimer) return

    this.reconnectAttempts += 1
    const delay = getSignallingReconnectDelay(
      this.reconnectAttempts
    )
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.openSocket()
    }, delay)
  }

  private async startReceiver(reporterId: string): Promise<void> {
    const peer = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' }
      ]
    })

    this.peer = peer

    const stream = new MediaStream()

    peer.ontrack = event => {
      if (this.peer !== peer) return

      stream.addTrack(event.track)
      this.onStream?.(stream)
      this.onStatus?.('ON AIR — Programme Output receiving media')
    }

    peer.onicecandidate = event => {
      if (this.peer !== peer || !event.candidate) return

      this.send({
        type: 'ice',
        to: reporterId,
        data: event.candidate.toJSON()
      })
    }

    peer.addTransceiver('video', { direction: 'recvonly' })
    peer.addTransceiver('audio', { direction: 'recvonly' })

    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)

    if (this.peer !== peer) return

    this.send({
      type: 'offer',
      to: reporterId,
      data: peer.localDescription
    })

    this.onStatus?.('Connecting to on-air reporter...')
  }

  disconnect(): void {
    this.shouldReconnect = false
    this.reconnectAttempts = 0
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    ++this.generation

    const socket = this.socket
    this.socket = null
    this.reporterId = null

    this.closePendingPeer()
    this.closePeer()
    socket?.close()
  }
}
