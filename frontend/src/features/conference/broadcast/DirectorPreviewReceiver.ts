import { apiPath } from '../../../app-paths';
import { getSignallingReconnectDelay } from './reconnect.ts'

type Signal = {
  type: string
  id?: string
  role?: string
  from?: string
  onAir?: string | null
  previewId?: string | null
  data?: RTCSessionDescriptionInit | RTCIceCandidateInit
}

export class DirectorPreviewReceiver {
  private socket: WebSocket | null = null
  private peer: RTCPeerConnection | null = null
  private reporterId: string | null = null
  private directorId: string | null = null
  private pendingIce: RTCIceCandidateInit[] = []
  private generation = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private shouldReconnect = false
  private webSocketUrl: string | null = null
  private authController: AbortController | null = null

  onStream?: (stream: MediaStream | null) => void
  onStatus?: (status: string) => void

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message))
    }
  }

  private closePeer(): void {
    this.peer?.close()
    this.peer = null
    this.pendingIce = []
    this.onStream?.(null)
  }

  async connect(url?: string): Promise<void> {
    if (this.shouldReconnect) return

    this.webSocketUrl =
      url ?? import.meta.env.VITE_CONFERENCE_TV_WS_URL

    if (
      typeof this.webSocketUrl !== 'string' ||
      !this.webSocketUrl.startsWith('wss://')
    ) {
      throw new Error('Secure TV WebSocket not configured')
    }

    this.shouldReconnect = true
    await this.openSocket()
  }

  private async openSocket(): Promise<void> {
    if (
      !this.shouldReconnect ||
      this.socket ||
      this.authController ||
      !this.webSocketUrl
    ) return

    const generation = ++this.generation
    const controller = new AbortController()
    this.authController = controller
    this.onStatus?.('Authorizing Director...')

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
        if (csrfResponse.status === 401 || csrfResponse.status === 403) {
          this.shouldReconnect = false
        }
        throw new Error('Unable to obtain CSRF token')
      }

      const csrf = await csrfResponse.json() as {
        csrfToken?: string
      }

      if (!csrf.csrfToken) {
        throw new Error('Missing CSRF token')
      }

      const admissionResponse = await fetch(
        apiPath('tv-director/admission'),
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          headers: {
            'csrf-token': csrf.csrfToken
          },
          signal: controller.signal
        }
      )

      if (!admissionResponse.ok) {
        if (
          admissionResponse.status === 401 ||
          admissionResponse.status === 403
        ) {
          this.shouldReconnect = false
        }
        throw new Error(
          `Director admission failed: HTTP ${admissionResponse.status}`
        )
      }

      const admission = await admissionResponse.json() as {
        token?: string
      }

      if (!admission.token) {
        throw new Error('Director admission token missing')
      }

      if (
        !this.shouldReconnect ||
        generation !== this.generation
      ) return

      const socket = new WebSocket(this.webSocketUrl)
      this.socket = socket

      socket.onopen = () => {
        if (generation !== this.generation || this.socket !== socket) return

        this.send({
          type: 'join',
          role: 'director',
          name: 'Programme Director',
          key: admission.token
        })
      }

      socket.onmessage = event => {
        if (generation !== this.generation || this.socket !== socket) return

        let message: Signal

        try {
          message = JSON.parse(event.data)
        } catch {
          return
        }

        if (message.type === 'joined' && message.role === 'director') {
          this.reconnectAttempts = 0
          this.directorId = message.id ?? null
          this.onStatus?.('Director connected')
        }

        if (message.type === 'state') {
          const selected = message.previewId ?? null

          if (selected !== this.reporterId) {
            this.reporterId = selected
            this.closePeer()

            if (selected) {
              void this.startPreview(selected).catch(error => {
                this.onStatus?.(
                  error instanceof Error
                    ? error.message
                    : 'Preview connection failed'
                )
              })
            }
          }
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
            this.onStatus?.('Preview negotiation failed')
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
          this.onStatus?.('Director signalling rejected')
          this.disconnect()
        }
      }

      socket.onclose = () => {
        if (this.socket !== socket) return

        this.socket = null
        this.reporterId = null
        this.directorId = null
        this.closePeer()
        this.onStatus?.(
          'Director signalling interrupted; reconnecting'
        )
        this.scheduleReconnect()
      }

      socket.onerror = () => {
        if (this.socket === socket) {
          this.onStatus?.('Director WebSocket error')
        }
      }
    } catch (error) {
      if (
        !controller.signal.aborted &&
        generation === this.generation
      ) {
        this.onStatus?.(
          error instanceof Error
            ? error.message
            : 'Director admission failed'
        )
        if (this.shouldReconnect) this.scheduleReconnect()
      }
    } finally {
      if (this.authController === controller) {
        this.authController = null
      }
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldReconnect || this.reconnectTimer) return

    this.reconnectAttempts += 1
    const delay = getSignallingReconnectDelay(this.reconnectAttempts)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.openSocket()
    }, delay)
  }

  private async startPreview(reporterId: string): Promise<void> {
    if (!this.directorId) return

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
      this.onStatus?.('PRIVATE PREVIEW connected')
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

    this.onStatus?.('Connecting private reporter preview...')
  }

  disconnect(): void {
    this.shouldReconnect = false
    this.reconnectAttempts = 0
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }

    ++this.generation
    this.authController?.abort()
    this.authController = null

    const socket = this.socket
    this.socket = null
    this.reporterId = null
    this.directorId = null

    this.closePeer()
    socket?.close()
  }
}
