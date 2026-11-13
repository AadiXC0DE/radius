import { selectSqliteStartupDiagnostics, type SqliteStartupDiagnostics } from './sqlite-startup-diagnostics.ts'

/** Content-free diagnostics carried with a terminal harness failure. */
export interface HarnessFailureDetails {
  failureCode: 'app_server_exited' | 'sqlite_state_init_failed'
  phase: 'startup' | 'turn'
  exitCode: number | null
  signal: string | null
  processAgeMs: number
  sqliteCause?: 'unknown'
  sqliteDiagnostics?: SqliteStartupDiagnostics
}

const SIGNALS = new Set([
  'SIGABRT', 'SIGALRM', 'SIGBUS', 'SIGCHLD', 'SIGCONT', 'SIGEMT', 'SIGFPE',
  'SIGHUP', 'SIGILL', 'SIGINFO', 'SIGINT', 'SIGIO', 'SIGIOT', 'SIGKILL',
  'SIGLOST', 'SIGPIPE', 'SIGPOLL', 'SIGPROF', 'SIGPWR', 'SIGQUIT', 'SIGSEGV',
  'SIGSTKFLT', 'SIGSTOP', 'SIGSYS', 'SIGTERM', 'SIGTRAP', 'SIGTSTP', 'SIGTTIN',
  'SIGTTOU', 'SIGURG', 'SIGUSR1', 'SIGUSR2', 'SIGVTALRM', 'SIGWINCH', 'SIGXCPU', 'SIGXFSZ',
])

/** Worker payloads are untrusted; do not forward arbitrary fields into telemetry. */
export function selectHarnessFailureDetails(value: unknown): HarnessFailureDetails | undefined {
  if (!value || typeof value !== 'object') return undefined
  const data = value as Record<string, unknown>
  if (data.failureCode !== 'app_server_exited' && data.failureCode !== 'sqlite_state_init_failed') return undefined
  if (data.phase !== 'startup' && data.phase !== 'turn') return undefined
  if (data.exitCode !== null && (typeof data.exitCode !== 'number' || !Number.isInteger(data.exitCode) || data.exitCode < -2147483648 || data.exitCode > 2147483647)) return undefined
  if (data.signal !== null && (typeof data.signal !== 'string' || !SIGNALS.has(data.signal))) return undefined
  if (typeof data.processAgeMs !== 'number' || !Number.isSafeInteger(data.processAgeMs) || data.processAgeMs < 0) return undefined
  const sqliteDiagnostics = data.failureCode === 'sqlite_state_init_failed' ? selectSqliteStartupDiagnostics(data.sqliteDiagnostics) : undefined
  return {
    failureCode: data.failureCode,
    phase: data.phase,
    exitCode: data.exitCode,
    signal: data.signal,
    processAgeMs: data.processAgeMs,
    // This Codex version discards the inner SQLite error. Never infer its cause.
    ...(data.failureCode === 'sqlite_state_init_failed' ? { sqliteCause: 'unknown' as const } : {}),
    ...(sqliteDiagnostics ? { sqliteDiagnostics } : {}),
  }
}
