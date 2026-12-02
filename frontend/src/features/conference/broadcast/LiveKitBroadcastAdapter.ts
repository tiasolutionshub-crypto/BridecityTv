import { Track, type RemoteTrack } from 'livekit-client'
import { ConferenceBroadcastStream } from './ConferenceBroadcastStream.ts'

export class LiveKitBroadcastAdapter {
  private broadcast: ConferenceBroadcastStream
  private tracks = new Map<string, RemoteTrack>()
  private videoElements = new Map<string, HTMLVideoElement>()

  constructor(broadcast: ConferenceBroadcastStream) {
    this.broadcast = broadcast
  }

  addTrack(
    participantId: string,
    trackId: string,
    track: RemoteTrack,
    element: HTMLMediaElement
  ): void {
    const key = `${participantId}:${trackId}`

    this.removeTrack(key)
    this.tracks.set(key, track)

    if (track.kind === Track.Kind.Video) {
      if (!(element instanceof HTMLVideoElement)) return

      this.videoElements.set(key, element)
      this.broadcast.addVideo(key, element)
    }

    if (track.kind === Track.Kind.Audio) {
      const mediaTrack = track.mediaStreamTrack

      if (mediaTrack) {
        this.broadcast.addAudio(key, mediaTrack)
      }
    }
  }

  removeTrack(key: string): void {
    const track = this.tracks.get(key)

    if (!track) return

    if (track.kind === Track.Kind.Video) {
      this.broadcast.removeVideo(key)
      this.videoElements.delete(key)
    }

    if (track.kind === Track.Kind.Audio) {
      this.broadcast.removeAudio(key)
    }

    this.tracks.delete(key)
  }

  removeParticipant(participantId: string): void {
    for (const key of [...this.tracks.keys()]) {
      if (key.startsWith(`${participantId}:`)) {
        this.removeTrack(key)
      }
    }
  }

  clear(): void {
    for (const key of [...this.tracks.keys()]) {
      this.removeTrack(key)
    }
  }
}
