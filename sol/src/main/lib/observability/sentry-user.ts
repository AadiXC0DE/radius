import { withSentryMain } from './sentry-runtime'
import { buildSolSentryUserContext } from './sentry-user-context'
import { getInstallId } from '@main/lib/install-id'
import { getWorkOSAuthSession } from '@main/lib/workos-auth'

export async function syncSentryUser(): Promise<void> {
  const installId = getInstallId()
  withSentryMain((Sentry) => {
    Sentry.setUser(buildSolSentryUserContext(null, installId))
    Sentry.setTag('installId', installId)
  })

  const session = await getWorkOSAuthSession().catch((error) => {
    console.warn('[sol:sentry-user] Failed to read WorkOS auth session:', error)
    return null
  })

  withSentryMain((Sentry) => {
    Sentry.setUser(buildSolSentryUserContext(session, installId))
    Sentry.setTag('installId', installId)
  })
}
