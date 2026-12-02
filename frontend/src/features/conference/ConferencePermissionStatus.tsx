import { useEffect, useState } from 'react'
import { apiPath } from '../../app-paths'

type PermissionState =
  | 'checking'
  | 'approved'
  | 'member'
  | 'unavailable'

type PermissionResponse = {
  status?: string
  canModerate?: boolean
}

export default function ConferencePermissionStatus() {
  const [permission, setPermission] =
    useState<PermissionState>('checking')

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    async function checkPermission() {
      try {
        const response = await fetch(
          apiPath('conferences/moderator-permission'),
          {
            method: 'GET',
            credentials: 'same-origin',
            cache: 'no-store',
            signal: controller.signal
          }
        )

        if (!active) return

        if (response.status === 403) {
          setPermission('member')
          return
        }

        if (!response.ok) {
          setPermission('unavailable')
          return
        }

        const data: PermissionResponse =
          await response.json()

        if (!active) return

        setPermission(
          data.status === 'success' &&
          data.canModerate === true
            ? 'approved'
            : 'unavailable'
        )
      } catch {
        if (active) {
          setPermission('unavailable')
        }
      }
    }

    void checkPermission()

    return () => {
      active = false
      controller.abort()
    }
  }, [])

  const messages: Record<PermissionState, string> = {
    checking: 'Checking moderator permission...',
    approved: 'Approved moderator permission verified.',
    member: 'Member access — moderator controls unavailable.',
    unavailable: 'Moderator permission unavailable or unverified.'
  }

  return (
    <p role="status" aria-live="polite">
      {messages[permission]}
    </p>
  )
}
