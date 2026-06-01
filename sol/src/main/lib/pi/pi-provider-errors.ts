export type PiProviderRateLimitError = {
  type: 'rate_limit'
  message: string
  retryAfterMs: number | null
}

const RATE_LIMIT_PATTERNS = [
  /rate[_ -]?limit/i,
  /too many requests/i,
  /tokens per min/i,
  /requests per min/i,
  /\bTPM\b/i,
  /\bRPM\b/i,
  /usage_limit_reached/i,
  /status(?:_code| code)?["']?\s*[:=]?\s*429/i,
  /\b429\b/,
]

const RETRY_AFTER_PATTERNS = [
  /please try again in\s+(-?\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?|m|mins?|minutes?)/i,
  /retry(?:-|\s*)after\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|sec|secs|seconds?|m|mins?|minutes?)?/i,
]

function unitToMs(value: number, unit: string | undefined): number {
  const normalized = unit?.toLowerCase() ?? 's'
  if (normalized === 'ms' || normalized.startsWith('millisecond')) return value
  if (normalized === 'm' || normalized.startsWith('min')) return value * 60_000
  return value * 1000
}

export function parseRetryAfterMs(message: string): number | null {
  for (const pattern of RETRY_AFTER_PATTERNS) {
    const match = pattern.exec(message)
    if (!match) continue
    const value = Number(match[1])
    if (!Number.isFinite(value)) continue
    return Math.max(0, Math.round(unitToMs(value, match[2])))
  }
  return null
}

export function parsePiProviderRateLimitError(message: unknown): PiProviderRateLimitError | null {
  const text = typeof message === 'string' ? message.trim() : ''
  if (!text) return null
  if (!RATE_LIMIT_PATTERNS.some((pattern) => pattern.test(text))) return null
  return {
    type: 'rate_limit',
    message: text,
    retryAfterMs: parseRetryAfterMs(text),
  }
}

export function isPiProviderRateLimitError(message: unknown): boolean {
  return parsePiProviderRateLimitError(message) !== null
}
