import { safeErrorAttributes } from '@inspector/observability'

type Sink = (level: 'warn' | 'error', event: string, attributes: Record<string, unknown>) => void
/** Selected subsystem warnings only. Never forwards arbitrary console text or arguments. */
export function installOperationalWarningReporter(target: Pick<Console, 'warn' | 'error'>, sink: Sink): () => void {
  const originals = { warn: target.warn, error: target.error }
  for (const level of ['warn', 'error'] as const) {
    target[level] = (...args: unknown[]) => {
      originals[level].apply(target, args)
      const prefix = typeof args[0] === 'string' ? /^\[(updates|browser-shell|chat-turn-service|agent-host|agent-harness[^\]]*|radius:update[^\]]*|profile[^\]]*)\]/.exec(args[0])?.[1] : undefined
      if (!prefix) return
      try {
        sink(level, 'runtime.operational_warning', { component: prefix.split(':')[0], argumentCount: args.length, ...safeErrorAttributes(args.find(value => value instanceof Error)) })
      } catch { /* Reporting cannot change application behavior. */ }
    }
  }
  return () => { target.warn = originals.warn; target.error = originals.error }
}

/** Stable install cohort without sending the install ID to a feature-flag vendor. */
export function inDiagnosticCohort(installId: string, percent: number): boolean {
  let hash = 2166136261
  for (const char of installId) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return (hash >>> 0) % 100 < percent
}
