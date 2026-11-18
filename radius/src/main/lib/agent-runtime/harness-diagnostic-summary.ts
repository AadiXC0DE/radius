/**
 * Only bounded classifications and numbers cross this telemetry boundary.
 * Sentry's default @password rule filters entire strings containing e.g. a
 * Rust `::auth` target, and keys containing `token` (even usage counters).
 * Keep these fields independent of freeform log text and credential names.
 */
const ERROR_CODES = [
  'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE',
] as const

const COMPONENTS = ['identity', 'model-catalog', 'model-stream', 'other'] as const
const FAILURE_KINDS = ['configuration', 'identity', 'rate-limit', 'server', 'timeout', 'connection', 'other'] as const

export interface HarnessDiagnosticSummary {
  component?: typeof COMPONENTS[number]
  failureKind?: typeof FAILURE_KINDS[number]
  errorCode?: typeof ERROR_CODES[number]
  httpStatus?: number
  retryAttempt?: number
  retryLimit?: number
}

/** Called on the message tail, after tracing spans have been removed. */
export function summarizeCodexDiagnostic(tail: string): HarnessDiagnosticSummary {
  const target = /^([a-z_]+(?:::[a-z_]+)*): /.exec(tail)?.[1] ?? ''
  const message = target ? tail.slice(target.length + 2) : tail
  const component = /^(codex_core::auth|codex_login)(::|$)/.test(target) ? 'identity'
    : /^codex_core::models_manager(::|$)/.test(target) ? 'model-catalog'
      : /^(codex_core::(?:client|session)|codex_api)(::|$)/.test(target) ? 'model-stream'
        : 'other'
  // Require a status label: arbitrary turn ids and usage counts are not HTTP errors.
  const status = /\b(?:HTTP(?:\/\d(?:\.\d)?)?|status(?:\s+code|_code)?)\s*[:=]?\s*([1-5]\d\d)\b/i.exec(message)
  const httpStatus = status ? Number(status[1]) : undefined
  const errorCode = ERROR_CODES.find((code) => new RegExp(`\\b${code}\\b`).test(message))
  const retry = /\b(?:retrying sampling request|retrying request|reconnecting)\s*\((\d{1,4})\/(\d{1,4})\)/i.exec(message)
  const failureKind = /Missing environment variable/i.test(message) ? 'configuration'
    : httpStatus === 429 || /rate.?limit|Too Many Requests/i.test(message) ? 'rate-limit'
      : httpStatus !== undefined && httpStatus >= 500 ? 'server'
        : /time(?:d? ?out)|ETIMEDOUT/i.test(message) ? 'timeout'
          : errorCode || /stream disconnected|connection (?:reset|refused|closed)|stream closed|stream dropped/i.test(message) ? 'connection'
            : component === 'identity' || httpStatus === 401 || httpStatus === 403 ? 'identity'
              : 'other'
  return {
    component,
    failureKind,
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(errorCode ? { errorCode } : {}),
    ...(retry ? { retryAttempt: Number(retry[1]), retryLimit: Number(retry[2]) } : {}),
  }
}

/** Worker data is untrusted; never spread it into a Sentry breadcrumb. */
export function selectHarnessDiagnosticSummary(data: Record<string, unknown> | undefined): HarnessDiagnosticSummary {
  const result: HarnessDiagnosticSummary = {}
  if (!data) return result
  result.component = COMPONENTS.find((value) => value === data.component)
  result.failureKind = FAILURE_KINDS.find((value) => value === data.failureKind)
  result.errorCode = ERROR_CODES.find((value) => value === data.errorCode)
  for (const key of ['httpStatus', 'retryAttempt', 'retryLimit'] as const) {
    const value = data[key]
    const min = key === 'httpStatus' ? 100 : 0
    const max = key === 'httpStatus' ? 599 : 9999
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) {
      result[key] = value
    }
  }
  return result
}
