const TRACE_PREFIX = '[permission-site-trace]'
const TRACE_RUN_ID = 'permission-site'
const TRACE_HYPOTHESIS_ID = 'prompt-stack'
// Opt-in only: these traces fire on every prompt subscribe/unsubscribe and each
// one is a console write plus an IPC round-trip to main.
const PERMISSION_SITE_TRACE_ENABLED =
  import.meta.env?.VITE_RADIUS_PERMISSION_SITE_TRACE === '1'

const REDACTED_KEY_PATTERNS = [
  /password/i,
  /token/i,
  /secret/i,
  /cookie/i,
  /clipboard/i,
  /^path$/i,
  /paths/i,
  /filePath/i,
  /savePath/i,
  /defaultPath/i,
  /handlePath/i,
  /deviceId/i,
  /serial/i,
  /fingerprint/i,
  /subject/i,
  /issuer/i,
]

function shouldRedactKey(key: string): boolean {
  return REDACTED_KEY_PATTERNS.some((pattern) => pattern.test(key))
}

function sanitizeTraceValue(value: unknown, key = '', depth = 0): unknown {
  if (shouldRedactKey(key)) {
    if (Array.isArray(value)) return `[redacted:${value.length}]`
    return '[redacted]'
  }
  if (value === null || value === undefined) return value
  if (typeof value === 'string') {
    return value.length > 180 ? `${value.slice(0, 177)}...` : value
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) {
    if (depth >= 2) return `[array:${value.length}]`
    return value.slice(0, 8).map((entry, index) =>
      sanitizeTraceValue(entry, `${key}[${index}]`, depth + 1),
    )
  }
  if (typeof value === 'object') {
    if (depth >= 2) return '[object]'
    const result: Record<string, unknown> = {}
    for (const [entryKey, entryValue] of Object.entries(value as Record<string, unknown>)) {
      result[entryKey] = sanitizeTraceValue(entryValue, entryKey, depth + 1)
    }
    return result
  }
  return String(value)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

function browserSurfaceSummary(value: unknown): Record<string, unknown> | undefined {
  const surface = asRecord(value)
  if (!Object.keys(surface).length) return undefined
  return {
    type: typeof surface.type === 'string' ? surface.type : undefined,
    permissionKind: typeof surface.permissionKind === 'string'
      ? surface.permissionKind
      : undefined,
    anchorHint: typeof surface.anchorHint === 'string' ? surface.anchorHint : undefined,
    ownerTabId: typeof surface.ownerTabId === 'number' ? surface.ownerTabId : undefined,
    ownerWindowId: typeof surface.ownerWindowId === 'number' ? surface.ownerWindowId : undefined,
    focusMode: typeof surface.focusMode === 'string' ? surface.focusMode : undefined,
  }
}

export function summarizePromptPayload(payload: unknown): Record<string, unknown> {
  const record = asRecord(payload)
  const keys = Object.keys(record).sort()
  if (!keys.length) return { type: payload === null ? 'null' : typeof payload }
  return {
    keys,
    permissionKind: typeof record.permissionKind === 'string'
      ? record.permissionKind
      : undefined,
    browserSurface: browserSurfaceSummary(record.browserSurface),
    acceptCount: Array.isArray(record.accept) ? record.accept.length : undefined,
    typeCount: Array.isArray(record.types) ? record.types.length : undefined,
    deviceCount: Array.isArray(record.devices) ? record.devices.length : undefined,
    certificateCount: Array.isArray(record.certificates)
      ? record.certificates.length
      : undefined,
    warningCount: Array.isArray(record.warnings) ? record.warnings.length : undefined,
    manifestKeys: record.manifest && typeof record.manifest === 'object'
      ? Object.keys(record.manifest as Record<string, unknown>).sort()
      : undefined,
  }
}

export function permissionSiteTrace(
  location: string,
  message: string,
  data: Record<string, unknown> = {},
): void {
  if (!PERMISSION_SITE_TRACE_ENABLED) return
  const safeData = sanitizeTraceValue(data) as Record<string, unknown>
  console.info(`${TRACE_PREFIX}[${location}] ${message}`, safeData)
  const browserShell = typeof window !== 'undefined' ? window.browserShell : undefined
  if (typeof browserShell?.debugLog === 'function') {
    void browserShell.debugLog({
      runId: TRACE_RUN_ID,
      hypothesisId: TRACE_HYPOTHESIS_ID,
      location,
      message,
      data: safeData,
    }).catch(() => {})
  }
}
