import type { BrowserShellWorkOSAuthSession } from '../../../shared/workos-auth/contracts'
import { buildRadiusSentryUserContext, type RadiusSentryUserContext } from './sentry-user-context'

type SentryUserSyncSink = {
  setTag: (key: string, value: string) => void
  setUser: (user: RadiusSentryUserContext) => void
}

type SentryUserSynchronizerRuntime = {
  getInstallId: () => string
  getWorkOSAuthSession: () => Promise<BrowserShellWorkOSAuthSession>
  onSessionReadError?: (error: unknown) => void
  onUserChanged?: (user: RadiusSentryUserContext, verified: boolean) => void
  withSentryMain: (fn: (sentry: SentryUserSyncSink) => void) => void | undefined
}

export function createSentryUserSynchronizer(runtime: SentryUserSynchronizerRuntime): () => Promise<void> {
  let syncGeneration = 0

  return async function syncSentryUser(): Promise<void> {
    const generation = ++syncGeneration
    const installId = runtime.getInstallId()
    runtime.onUserChanged?.(buildRadiusSentryUserContext(null, installId), false)
    runtime.withSentryMain((Sentry) => {
      Sentry.setUser(buildRadiusSentryUserContext(null, installId))
      Sentry.setTag('installId', installId)
    })

    const session = await runtime.getWorkOSAuthSession().catch((error) => {
      runtime.onSessionReadError?.(error)
      return null
    })

    if (generation !== syncGeneration) {
      return
    }

    const user = buildRadiusSentryUserContext(session, installId)
    runtime.onUserChanged?.(user, true)
    runtime.withSentryMain((Sentry) => {
      Sentry.setUser(user)
      Sentry.setTag('installId', installId)
    })
  }
}
