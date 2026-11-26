export type TvBridgeStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'ready'
  | 'error'

type Signal = {
  type: string
  id?: string
  from?: string
  data?: RTCSessionDescriptionInit | RTCIceCandidateInit
  reporters?: Array<{ id: string; ready: boolean }>
}

export class ConferenceTvBridge {
  private socket: WebSocket | null = null
  private stream: MediaStream | null = null
  private peers = new Map<string, RTCPeerConnection>()
  private iceQueue = new Map<string, RTCIceCandidateInit[]>()

  status: TvBridgeStatus = 'disconnected'
  reporterId: string | null = null
  onStatusChange?: (
    status: TvBridgeStatus,
    reporterId: string | null
  ) => void

  private updateStatus(status: TvBridgeStatus): void {
    this.status = status
    this.onStatusChange?.(status, this.reporterId)
  }

  private send(message: object): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message))
    }
  }

  private closePeer(id: string): void {
    this.peers.get(id)?.close()
    this.peers.delete(id)
    this.iceQueue.delete(id)
  }

  private async handleSignal(message: Signal): Promise<void> {
    if (!message.from || !message.data) return

    const id = message.from

    if (message.type === 'offer') {
      if (!this.stream) return

      this.closePeer(id)

      const peer = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' }
        ]
      })

      this.peers.set(id, peer)

      peer.onicecandidate = event => {
        if (event.candidate) {
          this.send({
            type: 'ice',
            to: id,
            data: event.candidate.toJSON()
          })
        }
      }

      for (const track of this.stream.getTracks()) {
        peer.addTrack(track, this.stream)
      }

      await peer.setRemoteDescription(
        message.data as RTCSessionDescriptionInit
      )

      const answer = await peer.createAnswer()
      await peer.setLocalDescription(answer)

      this.send({
        type: 'answer',
        to: id,
        data: peer.localDescription
      })

      for (const candidate of this.iceQueue.get(id) ?? []) {
        await peer.addIceCandidate(candidate)
      }

      this.iceQueue.delete(id)
    }

    if (message.type === 'ice') {
      const candidate = message.data as RTCIceCandidateInit
      const peer = this.peers.get(id)

      if (peer?.remoteDescription) {
        await peer.addIceCandidate(candidate)
      } else {
        const queue = this.iceQueue.get(id) ?? []
        queue.push(candidate)
        this.iceQueue.set(id, queue)
      }
    }
  }

  connect(
    url: string,
    credential: string,
    name: string,
    stream: MediaStream
  ): void {
    if (this.socket) {
      throw new Error('TV bridge already connected')
    }

    if (!url.startsWith('wss://')) {
      throw new Error('Secure WebSocket required')
    }

    if (!credential || !stream.active) {
      throw new Error('Authorization and active media required')
    }

    this.stream = stream
    this.reporterId = null
    this.updateStatus('connecting')

    const socket = new WebSocket(url)
    this.socket = socket

    socket.onopen = () => {
      this.send({
        type: 'join',
        role: 'reporter',
        name,
        key: credential
      })
    }

    socket.onmessage = event => {
      let message: Signal

      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }

      if (message.type === 'joined') {
        if (
          message.id === undefined ||
          !/^[0-9a-f-]{36}$/i.test(message.id)
        ) {
          this.disconnect()
          this.updateStatus('error')
          return
        }

        this.reporterId = message.id
        this.updateStatus('connected')
        this.send({ type: 'ready', ready: true })
      }

      if (message.type === 'state' && this.reporterId) {
        const reporter = message.reporters?.find(
          item => item.id === this.reporterId
        )

        if (reporter?.ready === true) {
          if (this.status !== 'ready') {
            this.updateStatus('ready')
          }
        } else if (this.status === 'ready') {
          this.updateStatus('connected')
        }
      }

      if (message.type === 'left' && message.id) {
        this.closePeer(message.id)
      }

      if (
        message.type === 'offer' ||
        message.type === 'ice'
      ) {
        void this.handleSignal(message).catch(error => {
          console.error('TV bridge signalling error:', error)
        })
      }

      if (message.type === 'error') {
        this.disconnect()
        this.updateStatus('error')
      }
    }

    socket.onclose = () => {
      if (this.socket === socket) {
        const failed = this.status === 'error'
        this.disconnect()

        if (failed) {
          this.updateStatus('error')
        }
      }
    }

    socket.onerror = () => {
      if (this.socket === socket) {
        this.updateStatus('error')
      }
    }
  }

  disconnect(): void {
    this.send({ type: 'ready', ready: false })

    const socket = this.socket
    this.socket = null

    socket?.close()

    for (const id of [...this.peers.keys()]) {
      this.closePeer(id)
    }

    this.iceQueue.clear()
    this.stream = null
    this.reporterId = null
    this.updateStatus('disconnected')
  }
}
