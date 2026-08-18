/**
 * Guard against JS listeners for synchronous fatal signals.
 *
 * Context (June 11 2026 prod freeze): `signal-exit` — pulled in transitively
 * by several dependencies — registers listeners for SIGTRAP/SIGABRT/SIGSYS.
 * When native code executes a deliberate trap instruction (Chromium-style
 * IMMEDIATE_CRASH / libuv's abort in the `uv_async_send` wakeup path compiles
 * to a BRK on arm64), the kernel delivers the signal to libuv's handler, the
 * handler returns, and execution resumes at the same trap instruction — an
 * infinite re-trap livelock (~400k signals/s) that pegs a core and freezes
 * the process instead of crashing it. It also preempts Crashpad/Sentry
 * minidumps that would identify the real culprit. Both the Electron main
 * process and the Pi sidecar froze this way.
 *
 * A JS listener for any synchronous fatal signal can only ever produce that
 * livelock — the faulting instruction cannot be skipped from a JS handler —
 * so the guard removes existing listeners for these signals and silently
 * drops future registrations, recording each blocked registrar so it can be
 * reported to Sentry (see `setFatalSignalGuardReporter`).
 */

export const FATAL_SYNC_SIGNALS = [
  'SIGTRAP',
  'SIGSYS',
  'SIGILL',
  'SIGSEGV',
  'SIGBUS',
  'SIGFPE',
  'SIGABRT',
  // Alias of SIGABRT on macOS/Linux. The guard matches listener event names,
  // not signal numbers, so both spellings must be blocked.
  'SIGIOT',
] as const

export type BlockedFatalSignalRegistration = {
  signal: string
  registrarStack: string
}

type FatalSignalGuardReporter = (registration: BlockedFatalSignalRegistration) => void

const MAX_PENDING_REPORTS = 100

let reporter: FatalSignalGuardReporter | null = null
let pendingReports: BlockedFatalSignalRegistration[] = []
let installed = false

function record(signal: string, registrarStack: string): void {
  const registration: BlockedFatalSignalRegistration = { signal, registrarStack }
  if (reporter) {
    reporter(registration)
    return
  }
  if (pendingReports.length < MAX_PENDING_REPORTS) {
    pendingReports.push(registration)
  }
}

/**
 * Reports are queued until a reporter is set so the guard can install before
 * Sentry (or the agent-host stdout channel) is ready without losing the
 * registrar stacks collected in between.
 */
export function setFatalSignalGuardReporter(next: FatalSignalGuardReporter): void {
  reporter = next
  const queued = pendingReports
  pendingReports = []
  for (const registration of queued) {
    next(registration)
  }
}

const LISTENER_METHODS = [
  'on',
  'addListener',
  'once',
  'prependListener',
  'prependOnceListener',
] as const

/**
 * Strips any already-registered listeners for the fatal signals and blocks
 * future registrations. Returns a restore function for tests; production
 * callers install once for the process lifetime and ignore it.
 */
export function installFatalSignalGuard(): () => void {
  if (installed) return () => {}
  installed = true

  const blocked = new Set<string>(FATAL_SYNC_SIGNALS)

  for (const signal of FATAL_SYNC_SIGNALS) {
    const existing = process.listenerCount(signal)
    if (existing > 0) {
      process.removeAllListeners(signal)
      record(signal, `<${existing} pre-existing listener(s) removed at guard install>`)
    }
  }

  const originals = new Map<(typeof LISTENER_METHODS)[number], NodeJS.Process['on']>()
  for (const method of LISTENER_METHODS) {
    const original = process[method].bind(process) as NodeJS.Process['on']
    originals.set(method, original)
    process[method] = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
      if (typeof event === 'string' && blocked.has(event)) {
        record(
          event,
          new Error(`blocked process.${method}('${event}')`).stack ?? '<no stack available>',
        )
        return process
      }
      return original(event as 'exit', listener as never)
    }) as NodeJS.Process['on']
  }

  return () => {
    for (const [method, original] of originals) {
      process[method] = original as never
    }
    installed = false
    reporter = null
    pendingReports = []
  }
}
