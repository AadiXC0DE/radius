/**
 * Stringify arbitrary values as JSON without throwing on the two cases
 * that trip up `JSON.stringify` in the wild:
 *
 *   1. `bigint` values — serialized as their decimal string representation.
 *   2. Circular object references — replaced with the literal `"[Circular]"`.
 *
 * Returns `null` if `JSON.stringify` still throws (e.g. a `toJSON()` method
 * on the value itself raises). Callers that need a textual fallback for the
 * `null` case (for example a `String(value)` coercion) should layer it on
 * top — keeping that policy out of this helper.
 */
export function safeJsonStringify(value: unknown, indent: number = 2): string | null {
  try {
    return JSON.stringify(value, createCircularSafeReplacer(), indent)
  } catch {
    return null
  }
}

function createCircularSafeReplacer() {
  const seen = new WeakSet<object>()
  return function replacer(this: unknown, _key: string, value: unknown) {
    if (typeof value === 'bigint') return value.toString()
    if (typeof value === 'object' && value !== null) {
      if (seen.has(value as object)) return '[Circular]'
      seen.add(value as object)
    }
    return value
  }
}
