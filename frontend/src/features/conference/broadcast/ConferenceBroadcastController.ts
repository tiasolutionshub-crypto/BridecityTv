import {
  ConferenceBroadcastStream
} from './ConferenceBroadcastStream.ts'

import {
  type ConferenceTvSelection
} from './ConferenceVideoCompositor.ts'

import {
  LiveKitBroadcastAdapter
} from './LiveKitBroadcastAdapter.ts'

export class ConferenceBroadcastController {
  readonly stream: ConferenceBroadcastStream
  readonly adapter: LiveKitBroadcastAdapter

  private prepared = false
  private stopped = false

  constructor() {
    this.stream = new ConferenceBroadcastStream()
    this.adapter =
      new LiveKitBroadcastAdapter(this.stream)
  }

  clearParticipantSelection(): void {
    this.stream.setSelectedParticipant(null)
  }

  selectParticipantForTv(
    participantId: string,
    authorized: boolean
  ): boolean {
    if (
      this.stopped ||
      !authorized ||
      typeof participantId !== 'string' ||
      participantId.trim().length === 0
    ) {
      return false
    }

    this.stream.setSelectedParticipant(
      participantId
    )

    return true
  }

  /**
   * Caller must verify every participant against
   * the current room, session and consent state.
   *
   * This is not a backend authorization service.
   */
  selectParticipantsForTv(
    selection: ConferenceTvSelection,
    authorizedParticipantIds: readonly string[]
  ): boolean {
    if (this.stopped) return false

    if (
      !Array.isArray(authorizedParticipantIds) ||
      !Array.isArray(selection.participantIds)
    ) {
      return false
    }

    const authorized =
      new Set(authorizedParticipantIds)

    if (
      selection.participantIds.some(
        id => !authorized.has(id)
      )
    ) {
      return false
    }

    try {
      this.stream.setSelection(selection)
      return true
    } catch {
      return false
    }
  }

  async prepare(): Promise<MediaStream> {
    if (this.stopped) {
      throw new Error(
        'Broadcast controller has been stopped'
      )
    }

    const output = await this.stream.start()
    this.prepared = true
    return output
  }

  isPrepared(): boolean {
    return this.prepared
  }

  async stop(): Promise<void> {
    if (this.stopped) return

    this.stopped = true
    this.prepared = false

    this.adapter.clear()
    await this.stream.stop()
  }
}
