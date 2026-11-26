import { readFile } from 'node:fs/promises'

export async function verifyConferenceTvReporterOwnership(
  roomId: string,
  reporterId: string
): Promise<boolean> {
  const baseUrl = process.env.CONFERENCE_TV_SERVER_URL
  const secretFile =
    process.env.CONFERENCE_TV_BACKEND_SECRET_FILE

  if (!baseUrl || !secretFile) {
    throw new Error(
      'Development TV reporter verification not configured'
    )
  }

  const url = new URL(
    '/internal/conference-tv/verify-reporter-ownership',
    baseUrl
  )

  if (
    url.protocol !== 'http:' ||
    url.hostname !== 'bridecity-tv-conference-dev-585o' ||
    url.port !== '3205'
  ) {
    throw new Error(
      'Unexpected reporter verification destination'
    )
  }

  const secret = (await readFile(secretFile, 'utf8')).trim()

  if (secret.length < 32) {
    throw new Error(
      'Invalid development TV authentication secret'
    )
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-conference-tv-secret': secret
    },
    body: JSON.stringify({
      roomId,
      reporterId
    }),
    signal: AbortSignal.timeout(5000)
  })

  if (!response.ok) {
    return false
  }

  const result: unknown = await response.json()

  if (
    !result ||
    typeof result !== 'object' ||
    !('status' in result) ||
    result.status !== 'success' ||
    !('verified' in result) ||
    result.verified !== true ||
    !('roomId' in result) ||
    result.roomId !== roomId ||
    !('reporterId' in result) ||
    result.reporterId !== reporterId
  ) {
    return false
  }

  return true
}
