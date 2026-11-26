import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getProgrammeOutputReconnectDelay,
  ProgrammeOutputReceiver
} from '../src/conferences/broadcast/ProgrammeOutputReceiver'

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

  closeFromServer(): void {
    this.readyState = 3
    this.onclose?.(new Event('close'))
  }
}

test('programme output reconnect delay uses capped exponential backoff', () => {
  assert.equal(getProgrammeOutputReconnectDelay(1, () => 0), 400)
  assert.equal(getProgrammeOutputReconnectDelay(2, () => 0), 800)
  assert.equal(getProgrammeOutputReconnectDelay(20, () => 1), 30_000)
})

test('programme output reconnects after signaling loss and stops on disconnect', async () => {
  const originalWebSocket = globalThis.WebSocket
  FakeWebSocket.instances = []
  globalThis.WebSocket =
    FakeWebSocket as unknown as typeof WebSocket

  const receiver = new ProgrammeOutputReceiver()

  try {
    receiver.connect('wss://programme-output.example.test')
    assert.equal(FakeWebSocket.instances.length, 1)

    FakeWebSocket.instances[0].closeFromServer()
    await new Promise(resolve => setTimeout(resolve, 650))
    assert.equal(FakeWebSocket.instances.length, 2)

    receiver.disconnect()
    FakeWebSocket.instances[1].closeFromServer()
    await new Promise(resolve => setTimeout(resolve, 650))
    assert.equal(FakeWebSocket.instances.length, 2)
  } finally {
    receiver.disconnect()
    globalThis.WebSocket = originalWebSocket
  }
})
