import { setSentryDiagnosticUser, withSentryMain } from './sentry-runtime'
import { createSentryUserSynchronizer } from './sentry-user-sync'
import { getInstallId } from '@main/lib/install-id'
import { getWorkOSAuthSession } from '@main/lib/workos-auth'

export const syncSentryUser = createSentryUserSynchronizer({
  getInstallId,
  getWorkOSAuthSession: () => getWorkOSAuthSession({ rejectIfUnavailable: true }),
  onUserChanged: setSentryDiagnosticUser,
  onSessionReadError: (error) => {
    console.warn('[radius:sentry-user] Failed to read WorkOS auth session:', error)
  },
  withSentryMain: (fn) => withSentryMain((Sentry) => fn(Sentry)),
})
