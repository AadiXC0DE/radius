import type { SentryMainSdk } from './sentry-runtime'

/** A recovered block is measurable without a native sampler or debugger session. */
export function createMainBlockReporter(Sentry: Pick<SentryMainSdk, 'captureEvent'>, now = Date.now) {
  let lastReportedAt = -Infinity
  return (blockedMs: number): void => {
    if (!Number.isFinite(blockedMs) || blockedMs < 5_000 || now() - lastReportedAt < 3_600_000) return
    lastReportedAt = now()
    Sentry.captureEvent({
      level: 'error',
      message: 'Main process event loop recovered after blocking',
      fingerprint: ['radius-main-event-loop-block'],
      tags: { component: 'runtime-health', ownedOperation: 'true', detection: 'after-recovery' },
      extra: { blockedMs: Math.round(blockedMs) },
    })
  }
}
