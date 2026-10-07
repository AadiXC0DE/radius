import type { BrowserShellChatEndPayload } from '@shared/chat/contracts'
import { selectHarnessFailureDetails } from '@shared/chat/harness-failure'

export interface HarnessFailureContext {
  requestId: string
  runId: string
  turnId: string
  conversationId: string
  provider: string
  model: string
}

export function buildHarnessFailureReport(payload: BrowserShellChatEndPayload, context: HarnessFailureContext) {
  if (payload.ok || payload.reason === 'aborted') return null
  const failure = selectHarnessFailureDetails(payload.harnessFailure)
  if (!failure) return null
  return {
    message: failure.failureCode === 'sqlite_state_init_failed'
      ? 'Codex local SQLite initialization failed'
      : 'Codex app-server exited before turn completion',
    options: {
      level: 'error' as const,
      tags: {
        component: 'agent-harness-failure',
        provider: context.provider,
        failureCode: failure.failureCode,
        phase: failure.phase,
      },
      // Correlation comes from main's active turn, never the worker's extras.
      extra: { ...failure, ...context },
      fingerprint: ['agent-harness-failure', context.provider, failure.failureCode, failure.phase],
    },
  }
}
