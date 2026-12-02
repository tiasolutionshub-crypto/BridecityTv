import { useEffect, useRef, useState } from 'react'
import { ProgrammeOutputReceiver } from './broadcast/ProgrammeOutputReceiver.ts'

export default function DevelopmentPublicViewer({
  publicPresentation = false
}: {
  publicPresentation?: boolean
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState(
    'Connecting to development television...'
  )
  const [onAir, setOnAir] = useState(false)

  useEffect(() => {
    const receiver = new ProgrammeOutputReceiver()
    const video = videoRef.current

    receiver.onStatus = message => {
      setStatus(message)

      if (message.startsWith('ON AIR')) {
        setOnAir(true)
      } else if (
        message.startsWith('OFF AIR') ||
        message === 'Programme Output disconnected' ||
        message === 'Programme Output signalling rejected'
      ) {
        setOnAir(false)
      }
    }

    receiver.onStream = stream => {
      if (!video) return

      video.srcObject = stream

      if (stream) {
        void video.play().catch(() => {
          setStatus(
            'Programme connected. Press Play to start viewing.'
          )
        })
      }
    }

    try {
      receiver.connect()
    } catch (error) {
      setStatus(
        error instanceof Error
          ? error.message
          : 'Unable to connect development television'
      )
    }

    return () => {
      receiver.disconnect()
      if (video) video.srcObject = null
    }
  }, [])

  return (
    <section
      aria-label={publicPresentation ? "Bride City Television" : "Bride City TV Development Public Viewer"}
      style={{
        width: '100%',
        maxWidth: 1100,
        margin: '0 auto',
        padding: '24px 16px',
        boxSizing: 'border-box'
      }}
    >
      <header style={{ marginBottom: 20 }}>
        <span>BRIDE CITY TELEVISION</span>
        <h1>{publicPresentation ? "Live Television" : "Public Television Viewer"}</h1>
        {!publicPresentation && <p>Development broadcast channel</p>}
      </header>

      <div
        style={{
          background: '#101827',
          borderRadius: 12,
          overflow: 'hidden',
          position: 'relative',
          aspectRatio: '16 / 9'
        }}
      >
        <video
          ref={videoRef}
          controls
          playsInline
          autoPlay
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            background: '#101827'
          }}
        />

        {!onAir && (
          <div
            style={{
              position: 'absolute',
              top: 12,
              right: 12,
              background: '#374151',
              color: 'white',
              padding: '7px 12px',
              borderRadius: 6,
              pointerEvents: 'none'
            }}
          >
            OFF AIR
          </div>
        )}
      </div>

      <p role="status" aria-live="polite">
        {status}
      </p>

      {!publicPresentation && (
        <p>
          Only authorized programmes are transmitted.
          Conference participation and television direction
          are not available from this viewing screen.
        </p>
      )}
    </section>
  )
}
