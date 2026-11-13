type DiagnosticReporter = (level: 'warn' | 'error', tag: string, args: unknown[]) => void
let diagnosticReporter: DiagnosticReporter | undefined
export function setDiagnosticReporter(reporter: DiagnosticReporter): void { diagnosticReporter = reporter }
function report(level: 'warn' | 'error', tag: string, args: unknown[]): void {
  try { diagnosticReporter?.(level, tag, args) } catch { /* Best effort. */ }
}

// Stub for `@inspector/logger`. The chat-core package imports
// `createLogger` to instrument streaming session events. In browser-shell
// we route to plain console with a tag prefix; this avoids pulling in
// `consola` (an extra ~50KB dep) just for log lines we don't surface.

export interface LoggerLike {
  debug: (...args: unknown[]) => void
  info: (...args: unknown[]) => void
  warn: (...args: unknown[]) => void
  error: (...args: unknown[]) => void
  log: (...args: unknown[]) => void
  decorative: (message: string) => void
  withTag: (tag: string) => LoggerLike
}

function makeLogger(tag: string): LoggerLike {
  const prefix = `[${tag}]`
  return {
    debug: (...args: unknown[]) => console.debug(prefix, ...args),
    info: (...args: unknown[]) => console.info(prefix, ...args),
    warn: (...args: unknown[]) => { console.warn(prefix, ...args); report('warn', tag, args) },
    error: (...args: unknown[]) => { console.error(prefix, ...args); report('error', tag, args) },
    log: (...args: unknown[]) => console.log(prefix, ...args),
    decorative: (message: string) => console.log(prefix, message),
    withTag: (childTag: string) => makeLogger(`${tag}:${childTag}`),
  }
}

export function createLogger(tag: string): LoggerLike {
  return makeLogger(tag)
}

export const logger = createLogger('inspector')

export function logInspectorBanner(): void {
  // No-op in browser-shell; the banner is verbose console art used by
  // the inspector main process boot sequence and isn't useful here.
}
