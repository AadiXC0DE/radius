import { withSentryMain } from './sentry-runtime'

/** Two things a Space window must never do, reported with the window ids the
 * ordinary window logs lack so the cause can be found from one occurrence:
 * become visible while its host shows its contents, and accept a close that
 * then neither completes nor is refused. */
export type SpaceWindowAnomaly = 'backing-window-exposed' | 'close-stalled'

const MAX_ISSUES_PER_KIND = 3
const MAX_LOGS_PER_KIND = 25
const counts = new Map<SpaceWindowAnomaly, number>()

const titles: Record<SpaceWindowAnomaly, string> = {
  'backing-window-exposed': 'A hidden Space window became visible',
  'close-stalled': 'A Space window close did not complete',
}

/** Window ids, counts, durations and flags only. Nothing here can carry a URL,
 * a title, a Space name or an error message. */
function project(input: Record<string, unknown>): Record<string, number | boolean> {
  const result: Record<string, number | boolean> = {}
  for (const [key, value] of Object.entries(input)) {
    if (typeof value === 'boolean') result[key] = value
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = Math.round(value)
  }
  return result
}

export function reportSpaceWindowAnomaly(kind: SpaceWindowAnomaly, details: Record<string, unknown>): void {
  const seen = (counts.get(kind) ?? 0) + 1
  counts.set(kind, seen)
  if (seen > MAX_LOGS_PER_KIND) return
  // Taken here, in the window event that found the anomaly: when app code
  // asked for it in the same turn, this stack names the caller.
  const error = new Error(titles[kind])
  error.name = 'SpaceWindowAnomaly'
  try {
    const data = { ...project(details), occurrence: seen }
    withSentryMain(Sentry => {
      Sentry.logger.warn(`radius.space.${kind}`, data)
      Sentry.addBreadcrumb({ category: 'space-window', message: kind, level: 'warning', data })
      if (seen > MAX_ISSUES_PER_KIND) return
      Sentry.captureException(error, {
        level: 'warning', fingerprint: ['space-window', kind],
        tags: { component: 'space-window', anomaly: kind }, extra: data,
      })
    })
  } catch { /* Diagnostics must never change what happens to a window. */ }
}
