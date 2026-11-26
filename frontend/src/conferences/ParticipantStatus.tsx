import { Track, type RemoteParticipant } from 'livekit-client'

type ParticipantStatusProps = {
  participant: RemoteParticipant
}

export default function ParticipantStatus({
  participant,
}: ParticipantStatusProps) {
  const microphone = participant.getTrackPublication(
    Track.Source.Microphone
  )

  const camera = participant.getTrackPublication(
    Track.Source.Camera
  )

  const microphoneActive =
    microphone !== undefined && !microphone.isMuted

  const cameraActive =
    camera !== undefined && !camera.isMuted

  return (
    <div className="bcc-participant-status">
      <strong>
        {participant.name || participant.identity}
      </strong>

      <span
        aria-label={
          microphoneActive
            ? 'Microphone active'
            : 'Microphone inactive'
        }
      >
        {microphoneActive ? 'Mic On' : 'Mic Off'}
      </span>

      <span aria-label={participant.isSpeaking ? 'Speaking' : 'Not speaking'}>
        {participant.isSpeaking ? 'Speaking' : 'Not speaking'}
      </span>

      <span
        aria-label={
          cameraActive
            ? 'Camera active'
            : 'Camera inactive'
        }
      >
        {cameraActive ? 'Camera On' : 'Camera Off'}
      </span>
    </div>
  )
}
