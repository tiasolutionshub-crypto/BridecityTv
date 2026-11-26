export function getSignallingReconnectDelay(
  attempt: number,
  random = Math.random
): number {
  const normalizedAttempt = Math.max(1, Math.floor(attempt))
  const baseDelay = Math.min(
    30_000,
    500 * 2 ** Math.min(normalizedAttempt - 1, 6)
  )

  return Math.min(
    30_000,
    Math.floor(baseDelay * (0.8 + random() * 0.4))
  )
}
