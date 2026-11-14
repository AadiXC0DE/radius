import { isChatAgentFailureEvent } from './chat-failure-sentry-filter.ts'

export const SENTRY_DIAGNOSTICS_GET_STATE_CHANNEL = 'browser-shell:sentry-diagnostics:get-state'
export const SENTRY_DIAGNOSTICS_CHANGED_EVENT = 'browser-shell:sentry-diagnostics:changed'

export type SentryDiagnosticBridge = {
  getState: () => Promise<boolean>
  onChanged: (callback: (enabled: boolean) => void) => () => void
}

// Example User: verified against the account identity on ISSUE-0 and
// Sentry issue. Match the account ID, never a display name/email.
const FULL_DIAGNOSTICS_USER_IDS: ReadonlySet<string> = new Set([
  'user_01TESTDIAGNOSTIC0000000000',
])

export function isFullSentryDiagnosticsUser(user: { id?: string } | null | undefined): boolean {
  return typeof user?.id === 'string' && FULL_DIAGNOSTICS_USER_IDS.has(user.id)
}

export function trackSentryDiagnosticState(
  api: SentryDiagnosticBridge,
  update: (enabled: boolean) => void,
): () => void {
  let revision = 0
  let disposed = false
  const unsubscribe = api.onChanged((enabled) => {
    if (disposed) return
    revision += 1
    update(enabled)
  })
  void Promise.resolve().then(() => api.getState()).then((enabled) => {
    if (!disposed && revision === 0) update(enabled)
  }).catch(() => {
    if (!disposed && revision === 0) update(false)
  })
  return () => {
    disposed = true
    unsubscribe()
  }
}

export function sentryDiagnosticTraceSampleRate(
  fullDiagnostics: boolean,
  defaultRate: number,
  inheritOrSampleWith: (rate: number) => number,
): number {
  // The diagnostic account must also override an unsampled parent. Other
  // accounts retain the SDK's normal parent-sampling behavior.
  return fullDiagnostics ? 1 : inheritOrSampleWith(defaultRate)
}

type EventProcessor = (...args: never[]) => unknown

/** Preserve explicit chat failures through noise filters; diagnostics also bypass dedupe. */
export function withSentryDiagnosticFilter<T extends { name: string; processEvent?: EventProcessor }>(
  integration: T,
  fullDiagnostics: () => boolean,
): T {
  const processEvent = integration.processEvent
  if (!processEvent || !['EventFilters', 'InboundFilters', 'Dedupe'].includes(integration.name)) return integration
  return {
    ...integration,
    processEvent(...args: Parameters<EventProcessor>) {
      const event = args[0] as { tags?: Record<string, unknown> } | undefined
      const explicitChatFailure = integration.name !== 'Dedupe' && (isChatAgentFailureEvent(event) || event?.tags?.ownedOperation === 'true')
      return fullDiagnostics() || explicitChatFailure ? args[0] : processEvent.apply(integration, args)
    },
  }
}
