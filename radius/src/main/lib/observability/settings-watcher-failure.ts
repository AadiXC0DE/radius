export type SettingsWatcherScope = 'project-settings' | 'radius-settings'

type CaptureMainException = (error: unknown, context: Record<string, unknown>) => void

const REPORT_THROTTLE_MS = 60_000
const lastReportedAt = new Map<string, number>()
let testCaptureException: CaptureMainException | null = null

type SettingsWatcherErrorDetails = {
  errorCode?: string
  errorName: string
  errno?: number | string
  syscall?: string
}

function errorRecord(error: unknown): Record<string, unknown> {
  return error !== null && typeof error === 'object'
    ? error as Record<string, unknown>
    : {}
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function optionalErrno(value: unknown): number | string | undefined {
  return typeof value === 'number' || typeof value === 'string' ? value : undefined
}

export function settingsWatcherFailureDiagnostics(error: unknown): SettingsWatcherErrorDetails {
  const record = errorRecord(error)
  return {
    errorCode: optionalString(record.code),
    errorName: error instanceof Error ? error.name : typeof error,
    errno: optionalErrno(record.errno),
    syscall: optionalString(record.syscall),
  }
}

function sanitizedSettingsWatcherError(
  scope: SettingsWatcherScope,
  error: unknown,
  details: SettingsWatcherErrorDetails,
): Error {
  const label = scope === 'project-settings' ? 'Project settings' : 'Radius settings'
  const reported = new Error(
    `${label} file watcher failed${details.errorCode ? ` (${details.errorCode})` : ''}`,
  )

  // Keep the original frames for diagnosis without sending the original first
  // line, which can contain a user or project path from the fs error message.
  if (error instanceof Error && error.stack?.includes('\n')) {
    reported.stack = `${reported.name}: ${reported.message}${error.stack.slice(error.stack.indexOf('\n'))}`
  }
  return reported
}

function reportKey(scope: SettingsWatcherScope, details: SettingsWatcherErrorDetails): string {
  return [scope, details.errorCode, details.errno, details.syscall].join(':')
}

export function captureSettingsWatcherFailure(
  scope: SettingsWatcherScope,
  error: unknown,
): void {
  const details = settingsWatcherFailureDiagnostics(error)
  const key = reportKey(scope, details)
  const now = Date.now()
  const previous = lastReportedAt.get(key)
  if (previous !== undefined && now - previous < REPORT_THROTTLE_MS) return
  lastReportedAt.set(key, now)

  const reportedError = sanitizedSettingsWatcherError(scope, error, details)
  const context = {
    scope: `settings-watcher:${scope}`,
    operation: 'watch',
    recovery: 'live-reload-disabled',
    reportThrottleMs: REPORT_THROTTLE_MS,
    ...details,
  }

  if (testCaptureException) {
    try {
      testCaptureException(reportedError, context)
    } catch (captureError) {
      reportCaptureFailure(captureError)
    }
    return
  }

  // Keep the Sentry/Electron dependency out of Node-only settings tests and
  // only load it when a real watcher failure needs to be reported.
  void import('./sentry-platform')
    .then(({ captureMainException }) => captureMainException(reportedError, context))
    .catch(reportCaptureFailure)
}

function reportCaptureFailure(captureError: unknown): void {
  try {
    // Telemetry must never turn a recovered watcher failure back into a fatal error.
    console.warn('[settings-watcher] Failed to report watcher error', captureError)
  } catch {
    // Console output is also best effort during shutdown.
  }
}

export function _setSettingsWatcherFailureCaptureForTests(
  capture: CaptureMainException | null,
): void {
  testCaptureException = capture
  lastReportedAt.clear()
}
