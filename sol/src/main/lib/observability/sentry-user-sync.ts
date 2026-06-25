import type { BrowserShellWorkOSAuthSession } from '../../../shared/workos-auth/contracts'
import { buildSolSentryUserContext, type SolSentryUserContext } from './sentry-user-context'

type SentryUserSyncSink = {
  setTag: (key: string, value: string) => void
  setUser: (user: SolSentryUserContext) => void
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
      Sentry.setUser(buildSolSentryUserContext(null, installId))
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
      Sentry.setUser(buildSolSentryUserContext(session, installId))
      Sentry.setTag('installId', installId)
    })
  }
}
