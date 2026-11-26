export class ConferenceAudioMixer {
  private context: AudioContext

  private destination:
    MediaStreamAudioDestinationNode

  private sources = new Map<
    string,
    {
      source: MediaStreamAudioSourceNode
      gain: GainNode
    }
  >()

  private selectedParticipantIds = new Set<string>()

  private volumes = new Map<string, number>()

  private isSelected(sourceId: string): boolean {
    for (const participantId of
      this.selectedParticipantIds) {
      if (
        sourceId === participantId ||
        sourceId.startsWith(participantId + ':')
      ) {
        return true
      }
    }

    return false
  }

  private applyVolume(sourceId: string): void {
    const entry = this.sources.get(sourceId)
    if (!entry) return

    const volume = this.volumes.get(sourceId) ?? 1

    entry.gain.gain.value =
      this.isSelected(sourceId) ? volume : 0
  }

  setSelectedParticipant(
    participantId: string | null
  ): void {
    this.setSelectedParticipants(
      participantId ? [participantId] : []
    )
  }

  setSelectedParticipants(
    participantIds: string[]
  ): void {
    this.selectedParticipantIds =
      new Set(participantIds)

    for (const sourceId of this.sources.keys()) {
      this.applyVolume(sourceId)
    }
  }

  getSelectedParticipant(): string | null {
    return this.selectedParticipantIds
      .values()
      .next()
      .value ?? null
  }

  getSelectedParticipants(): string[] {
    return [...this.selectedParticipantIds]
  }

  constructor() {
    this.context = new AudioContext()

    this.destination =
      this.context.createMediaStreamDestination()
  }

  async start(): Promise<MediaStreamTrack> {
    await this.context.resume()

    const track = this.destination.stream
      .getAudioTracks()[0]

    if (!track) {
      throw new Error('Conference audio unavailable')
    }

    return track
  }

  addParticipant(
    participantId: string,
    track: MediaStreamTrack
  ): void {
    this.removeParticipant(participantId)

    if (track.kind !== 'audio') {
      throw new Error('Expected an audio track')
    }

    const stream = new MediaStream([track])

    const source =
      this.context.createMediaStreamSource(stream)

    const gain = this.context.createGain()
    gain.gain.value = 0

    source.connect(gain)
    gain.connect(this.destination)

    this.sources.set(participantId, {
      source,
      gain
    })

    this.applyVolume(participantId)
  }

  removeParticipant(participantId: string): void {
    const entry = this.sources.get(participantId)
    if (!entry) return

    entry.source.disconnect()
    entry.gain.disconnect()

    this.sources.delete(participantId)
    this.volumes.delete(participantId)
  }

  setParticipantVolume(
    participantId: string,
    volume: number
  ): void {
    const normalizedVolume =
      Math.max(0, Math.min(1, volume))

    this.volumes.set(
      participantId,
      normalizedVolume
    )

    this.applyVolume(participantId)
  }

  async stop(): Promise<void> {
    for (const participantId of this.sources.keys()) {
      this.removeParticipant(participantId)
    }

    await this.context.close()
  }
}
