import assert from 'node:assert/strict'
import test from 'node:test'
import { DirectorPreviewReceiver } from '../src/conferences/broadcast/DirectorPreviewReceiver'

class FakeWebSocket {
  static readonly OPEN = 1
  static instances: FakeWebSocket[] = []

  readyState = 0
  onopen: ((event: Event) => void) | null = null
  onclose: ((event: Event) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  readonly sent: string[] = []

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this)
  }

  send(message: string): void {
    this.sent.push(message)
  }

  close(): void {
    this.readyState = 3
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.onopen?.(new Event('open'))
  }

  closeFromServer(): void {
    this.readyState = 3
    this.onclose?.(new Event('close'))
  }

  deliver(message: object): void {
    this.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify(message)
      })
    )
  }
}

test('director preview reauthorizes after signaling loss and stops on disconnect', async () => {
  const originalWebSocket = globalThis.WebSocket
  const originalFetch = globalThis.fetch
  const originalRandom = Math.random
  let admissionToken = 0
  FakeWebSocket.instances = []
  globalThis.WebSocket =
    FakeWebSocket as unknown as typeof WebSocket
  Math.random = () => 0
  globalThis.fetch = async input => {
    const url = String(input)

    if (url.endsWith('/auth/csrf-token')) {
      return new Response(
        JSON.stringify({ csrfToken: 'csrf-token' }),
        { status: 200 }
      )
    }

    if (url.endsWith('/tv-director/admission')) {
      admissionToken += 1
      return new Response(
        JSON.stringify({ token: `admission-${admissionToken}` }),
        { status: 200 }
      )
    }

    return new Response(null, { status: 404 })
  }

  const receiver = new DirectorPreviewReceiver()

  try {
    await receiver.connect('wss://director.example.test')
    assert.equal(FakeWebSocket.instances.length, 1)

    const first = FakeWebSocket.instances[0]!
    first.open()
    assert.equal(
      JSON.parse(first.sent[0]!).key,
      'admission-1'
    )

    first.closeFromServer()
    await new Promise(resolve => setTimeout(resolve, 450))
    assert.equal(FakeWebSocket.instances.length, 2)
    assert.equal(admissionToken, 2)

    const second = FakeWebSocket.instances[1]!
    second.open()
    assert.equal(
      JSON.parse(second.sent[0]!).key,
      'admission-2'
    )

    const sentBeforeStaleMessage = second.sent.length
    first.deliver({ type: 'state', previewId: 'stale-reporter' })
    assert.equal(second.sent.length, sentBeforeStaleMessage)

    receiver.disconnect()
    second.closeFromServer()
    await new Promise(resolve => setTimeout(resolve, 450))
    assert.equal(FakeWebSocket.instances.length, 2)
    assert.equal(admissionToken, 2)
  } finally {
    receiver.disconnect()
    globalThis.WebSocket = originalWebSocket
    globalThis.fetch = originalFetch
    Math.random = originalRandom
  }
})
