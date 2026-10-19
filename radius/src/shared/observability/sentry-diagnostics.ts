import type { BrowserShellWorkOSAuthSession } from '../workos-auth/contracts'

// Example User: verified against the account identity on ISSUE-0 and
// Sentry issue. Match the account ID, never a display name/email.
const FULL_DIAGNOSTICS_USER_IDS: ReadonlySet<string> = new Set([
  'user_01TESTDIAGNOSTIC0000000000',
])

export function isFullSentryDiagnosticsUser(user: { id?: string } | null | undefined): boolean {
  return typeof user?.id === 'string' && FULL_DIAGNOSTICS_USER_IDS.has(user.id)
}

export function isFullSentryDiagnosticsSession(session: BrowserShellWorkOSAuthSession | null | undefined): boolean {
  return session?.authenticated === true && isFullSentryDiagnosticsUser(session.user)
}

export function trackSentryDiagnosticSession(
  api: {
    getSession: () => Promise<BrowserShellWorkOSAuthSession>
    onChanged: (callback: (session: BrowserShellWorkOSAuthSession) => void) => () => void
  },
  update: (enabled: boolean) => void,
): () => void {
  let revision = 0
  let disposed = false
  const unsubscribe = api.onChanged((session) => {
    revision += 1
    update(isFullSentryDiagnosticsSession(session))
  })
  void Promise.resolve().then(() => api.getSession()).then((session) => {
    if (!disposed && revision === 0) update(isFullSentryDiagnosticsSession(session))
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

/** Keep the SDK's exact filters for normal accounts, bypass noise/dedupe for diagnostics. */
export function withSentryDiagnosticFilter<T extends { name: string; processEvent?: EventProcessor }>(
  integration: T,
  fullDiagnostics: () => boolean,
): T {
  const processEvent = integration.processEvent
  if (!processEvent || !['EventFilters', 'InboundFilters', 'Dedupe'].includes(integration.name)) return integration
  return {
    ...integration,
    processEvent(...args: Parameters<EventProcessor>) {
      return fullDiagnostics() ? args[0] : processEvent.apply(integration, args)
    },
  }
}
