import { withSentryMain } from './sentry-runtime'
import { getCurrentUser } from '@main/lib/auth/workos-token-storage'
import { getInstallId } from '@main/lib/install-id'

export function syncSentryUser(): void {
  withSentryMain((Sentry) => {
    const user = getCurrentUser()
    if (user) {
      Sentry.setUser({
        id: user.id,
        email: user.email,
        username: user.name || [user.firstName, user.lastName].filter(Boolean).join(' ') || undefined,
      })
      return
    }

    Sentry.setUser({ id: getInstallId() })
  })
}
