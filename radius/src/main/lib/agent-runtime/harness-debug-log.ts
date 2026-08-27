const HARNESS_DEBUG_ENABLED =
  process.env.RADIUS_CHAT_DEBUG === '1' ||
  process.env.RADIUS_CHAT_SEND_DEBUG === '1' ||
  process.env.RADIUS_HARNESS_DEBUG === '1' ||
  process.env.RADIUS_CLAUDE_CODE_DEBUG === '1' ||
  process.env.RADIUS_CURSOR_AGENT_DEBUG === '1'

const SENSITIVE_KEY = /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|authorization|cookie|password|secret|credential(?!source|type))/i
const ENVIRONMENT_KEY = /(?:^|_|[a-z])(?:env|environment)$/i
const BEARER_VALUE = /\bBearer\s+[^\s,;]+/gi
const KNOWN_KEY_VALUE = /\b(?:sk|rk|pk|key)-[A-Za-z0-9._-]{8,}\b/g
const ASSIGNMENT_VALUE = /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD))=([^\s]+)/gi

function redactUrl(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return value
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return value
  }
}

export function redactHarnessLogText(value: string): string {
  const urlRedacted = value.replace(/https?:\/\/[^\s"']+/gi, (url) => redactUrl(url))
  return urlRedacted
    .replace(BEARER_VALUE, 'Bearer [redacted]')
    .replace(KNOWN_KEY_VALUE, '[redacted]')
    .replace(ASSIGNMENT_VALUE, '$1=[redacted]')
}

export function redactHarnessLogValue(
  value: unknown,
  key = '',
  seen = new WeakSet<object>(),
): unknown {
  if (SENSITIVE_KEY.test(key) && !/credentialSource|credentialType/i.test(key)) return '[redacted]'
  if (typeof value === 'string') return redactUrl(redactHarnessLogText(value))
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return '[circular]'
  seen.add(value)
  if (value instanceof Error) {
    return { name: value.name, message: redactHarnessLogText(value.message) }
  }
  if (Array.isArray(value)) return value.map((entry) => redactHarnessLogValue(entry, key, seen))
  const record = value as Record<string, unknown>
  if (ENVIRONMENT_KEY.test(key)) {
    return Object.fromEntries(Object.keys(record).map((name) => [name, record[name] !== undefined]))
  }
  return Object.fromEntries(
    Object.entries(record).map(([entryKey, entryValue]) => [
      entryKey,
      redactHarnessLogValue(entryValue, entryKey, seen),
    ]),
  )
}

export function redactHarnessLogDetails(detail: Record<string, unknown>): Record<string, unknown> {
  return redactHarnessLogValue(detail) as Record<string, unknown>
}

export function debugHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  if (!HARNESS_DEBUG_ENABLED) return
  console.info('[browser-shell:harness-debug]', stage, redactHarnessLogDetails(detail))
}

export function warnHarnessRuntime(stage: string, detail: Record<string, unknown> = {}): void {
  console.warn('[browser-shell:harness-debug]', stage, redactHarnessLogDetails(detail))
}
