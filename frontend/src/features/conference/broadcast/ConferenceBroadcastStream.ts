import {
  ConferenceVideoCompositor,
  type ConferenceTvSelection,
  type ConferenceTvSceneTransform
} from './ConferenceVideoCompositor.ts'

import { ConferenceAudioMixer } from './ConferenceAudioMixer.ts'

export class ConferenceBroadcastStream {
  private video = new ConferenceVideoCompositor()
  private audio = new ConferenceAudioMixer()

  private output: MediaStream | null = null

  private selection: ConferenceTvSelection = {
    layout: 'single',
    participantIds: []
  }

  setSelectedParticipant(
    participantId: string | null
  ): void {
    this.setSelection({
      layout: 'single',
      participantIds: participantId
        ? [participantId]
        : []
    })
  }

  setSelection(
    selection: ConferenceTvSelection
  ): void {
    // Validate the entire selection before updating
    // either output component.
    const limits = {
      single: 1,
      'grid-2': 2,
      'grid-3': 3,
      'grid-4': 4,
      'grid-6': 6,
      speaker: 4,
      'picture-in-picture': 2
    } as const

    if (
      !Object.prototype.hasOwnProperty.call(
        limits,
        selection.layout
      )
    ) {
      throw new Error('Invalid television layout')
    }

    const limit = limits[selection.layout]

    if (
      !Array.isArray(selection.participantIds) ||
      selection.participantIds.length > limit ||
      selection.participantIds.some(
        id =>
          typeof id !== 'string' ||
          id.trim().length === 0
      ) ||
      new Set(selection.participantIds).size !==
        selection.participantIds.length
    ) {
      throw new Error('Invalid television participant set')
    }

    const next: ConferenceTvSelection = {
      layout: selection.layout,
      participantIds: [...selection.participantIds]
    }

    // No stream or track is recreated here.
    this.video.setSelection(next)
    this.audio.setSelectedParticipants(
      next.participantIds
    )

    this.selection = next
  }

  getSelection(): ConferenceTvSelection {
    return {
      layout: this.selection.layout,
      participantIds: [...this.selection.participantIds]
    }
  }

  setSceneTransform(
    transform: ConferenceTvSceneTransform
  ): void {
    this.video.setSceneTransform(transform)
  }

  getSelectedParticipant(): string | null {
    return this.selection.participantIds[0] ?? null
  }

  getVideoDiagnosticState() {
    return this.video.getDiagnosticState()
  }

  addVideo(
    participantId: string,
    element: HTMLVideoElement
  ): void {
    this.video.addParticipant(
      participantId,
      element
    )
  }

  removeVideo(participantId: string): void {
    this.video.removeParticipant(participantId)
  }

  addAudio(
    participantId: string,
    track: MediaStreamTrack
  ): void {
    this.audio.addParticipant(
      participantId,
      track
    )
  }

  removeAudio(participantId: string): void {
    this.audio.removeParticipant(participantId)
  }

  setVolume(
    participantId: string,
    volume: number
  ): void {
    this.audio.setParticipantVolume(
      participantId,
      volume
    )
  }

  async start(): Promise<MediaStream> {
    if (this.output) {
      return this.output
    }

    const audioTrack = await this.audio.start()
    const videoStream = this.video.start()

    this.output = new MediaStream([
      ...videoStream.getVideoTracks(),
      audioTrack
    ])

    return this.output
  }

  getStream(): MediaStream | null {
    return this.output
  }

  async stop(): Promise<void> {
    this.video.stop()

    if (this.output) {
      this.output.getVideoTracks()
        .forEach(track => track.stop())
    }

    await this.audio.stop()
    this.output = null
  }
}
