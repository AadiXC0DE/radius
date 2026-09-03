/**
 * Always produce a non-empty, descriptive message for a value thrown out of a
 * browser_run cell — including non-Error throws and Errors with empty messages —
 * so the failure is never opaque (never collapses to a generic "Tool failed").
 */
export function normalizeBrowserRunErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = (error.message || '').trim()
    if (message) return message
    return `${error.name || 'Error'} thrown with no message`
  }
  if (typeof error === 'string') {
    return error.trim() || 'browser_run cell threw an empty string'
  }
  // Cells run in a separate vm realm, so their Errors (ReferenceError for an
  // unknown global, a rejected facade call, ...) fail `instanceof Error` here
  // yet still carry the message the model needs.
  if (error && typeof error === 'object') {
    try {
      const record = error as { message?: unknown; name?: unknown }
      const message = typeof record.message === 'string' ? record.message.trim() : ''
      if (message) return message
      if (typeof record.name === 'string' && record.name.trim()) return `${record.name.trim()} thrown with no message`
    } catch {
      // A thrown object with throwing accessors must not mask the original
      // failure; fall through to the serialization and typeof fallbacks.
    }
  }
  try {
    const serialized = JSON.stringify(error)
    if (serialized && serialized !== '{}' && serialized !== 'null') {
      return `browser_run cell threw a non-error value: ${serialized.slice(0, 300)}`
    }
  } catch {
    // fall through to the typeof fallback
  }
  return `browser_run cell threw a non-error value of type ${typeof error}`
}
