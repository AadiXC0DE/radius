export interface AgentErrorDetails {
  message: string | null
  type?: string
  code?: string
}

/** The provider's image-count rejection needs context recovery, not backoff. */
export function isImageCountLimitError(error: unknown): boolean {
  return /\bExceeded maximum number of images \(\d+\) allowed in the request\b/iu.test(
    getAgentErrorDetails(error).message ?? '',
  )
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Unwrap provider JSON envelopes without requiring a particular agent or prefix. */
export function getAgentErrorDetails(error: unknown, depth = 0): AgentErrorDetails {
  if (depth > 4 || error == null) return { message: null }

  if (typeof error === 'string') {
    const message = error.trim()
    if (!message) return { message: null }
    // Some harnesses prefix the JSON body with an HTTP status or "API Error".
    const start = message.indexOf('{')
    const end = message.lastIndexOf('}')
    if (start !== -1 && end > start && message.length <= 64_000) {
      try {
        const details = getAgentErrorDetails(JSON.parse(message.slice(start, end + 1)), depth + 1)
        if (details.message) return details
      } catch {
        // Plain text and malformed JSON are still useful error messages.
      }
    }
    return { message }
  }

  if (typeof error !== 'object' || Array.isArray(error)) return { message: null }
  const record = error as Record<string, unknown>
  const type = nonEmptyString(record.type) ?? nonEmptyString(record.name)
  const code = typeof record.code === 'number' ? String(record.code) : nonEmptyString(record.code)
  // A nested error object is authoritative, but a sibling message is more
  // informative than a bare error label such as "invalid_request".
  const nestedError = typeof record.error === 'object' ? record.error : undefined
  for (const value of [nestedError, record.message, record.errorMessage, record.error]) {
    const details = getAgentErrorDetails(value, depth + 1)
    if (details.message) {
      return { ...details, type: details.type ?? type, code: details.code ?? code }
    }
  }
  return { message: null, type, code }
}
