import type { HarnessFailureDetails } from '@shared/chat/harness-failure'

/** Match the native fatal error, not arbitrary text containing SQLite words. */
export function isCodexSqliteInitializationFailure(line: string): boolean {
  return /^Error: failed to initialize sqlite state runtime (?:under |after moving )/u.test(line.trim())
}

export function describeCodexAppServerFailure(failure: HarnessFailureDetails): string {
  const exit = failure.exitCode === null ? '' : ` with code ${failure.exitCode}`
  const signal = failure.signal ? ` (${failure.signal})` : ''
  const detail = `Codex app-server exited${exit}${signal} before the turn completed.`
  return failure.failureCode === 'sqlite_state_init_failed'
    ? `Codex couldn't initialize its local database (SQLite initialization failed). ${detail}`
    : detail
}
