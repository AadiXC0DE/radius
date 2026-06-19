import { withSentryMain } from './sentry-runtime'
import { getInstallId } from '@main/lib/install-id'

export function syncSentryUser(): void {
  withSentryMain((Sentry) => {
    Sentry.setUser({ id: getInstallId() })
  })
}
