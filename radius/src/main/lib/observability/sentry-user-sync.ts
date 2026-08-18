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
  withSentryMain: (fn: (sentry: SentryUserSyncSink) => void) => void | undefined
}

export function createSentryUserSynchronizer(runtime: SentryUserSynchronizerRuntime): () => Promise<void> {
  let syncGeneration = 0

  return async function syncSentryUser(): Promise<void> {
    const generation = ++syncGeneration
    const installId = runtime.getInstallId()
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

    runtime.withSentryMain((Sentry) => {
      Sentry.setUser(buildRadiusSentryUserContext(session, installId))
      Sentry.setTag('installId', installId)
    })
  }
}
