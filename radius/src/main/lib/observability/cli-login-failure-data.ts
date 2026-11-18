import { CliLoginError } from '../agent-runtime/cli-login-diagnostics.ts'

export interface CliLoginFailureContext {
  attemptId: string
  phase: 'runtime-setup' | 'login-process'
  durationMs: number
}

export function buildClaudeLoginFailureReport(error: unknown, context: CliLoginFailureContext) {
  if (error instanceof Error && error.name === 'AbortError') return null
  const details = error instanceof CliLoginError ? error.details : {
    phase: context.phase,
    failureKind: context.phase === 'runtime-setup' ? 'runtime-setup' : 'unknown',
    durationMs: context.durationMs,
  }
  return {
    message: 'Claude Code sign-in failed',
    options: {
      level: 'error' as const,
      tags: {
        component: 'agent-login',
        provider: 'claude-code',
        phase: details.phase,
        failureKind: details.failureKind,
      },
      // No error.message/stack, output, URL, config, environment, or credentials.
      // Shallow fixed fields survive Sentry's default normalization and scrubbing.
      extra: { ...details, attemptId: context.attemptId },
      fingerprint: ['agent-login', 'claude-code', details.phase, details.failureKind],
    },
  }
}
