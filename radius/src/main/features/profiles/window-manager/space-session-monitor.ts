import { createHash, randomUUID } from 'node:crypto'
import { withSentryMain } from '@main/lib/observability/sentry-runtime'
import type { SpaceSessionDecision, SpaceSessionReference } from './space-session-router'

const launchSalt = randomUUID()
const fingerprint = (value: unknown) => createHash('sha256').update(launchSalt).update(JSON.stringify(value)).digest('hex').slice(0, 16)
const reference = (ref: SpaceSessionReference | null) => ref ? fingerprint([ref.profileId, ref.spaceId, ref.sessionId]) : null

export function projectSpaceSessionDecision(decision: SpaceSessionDecision) {
  const counts = (saved: SpaceSessionDecision['saved']) => ({ tabs: saved?.tabs.length ?? 0, groups: saved?.groups.length ?? 0 })
  return {
    reason: decision.reason,
    source: reference(decision.source),
    space: fingerprint([decision.space.profileId, decision.space.id]),
    selected: reference(decision.selected),
    selectedCounts: counts(decision.saved),
    candidateCount: decision.candidates.length,
    candidates: decision.candidates.slice(0, 20).map(saved => ({
      session: fingerprint([decision.space.profileId, decision.space.id, saved.id]), ...counts(saved),
      selected: saved.id === decision.selected?.sessionId,
    })),
  }
}

export function reportSpaceSessionDecision(decision: SpaceSessionDecision): void {
  const anomaly = decision.reason === 'missing-associated' || decision.reason === 'unassigned'
  const data = projectSpaceSessionDecision(decision)
  withSentryMain(Sentry => {
    Sentry.addBreadcrumb({ category: 'space-session-restore', message: 'space-session-selection',
      level: anomaly ? 'warning' : 'info', data })
    if (anomaly) Sentry.captureMessage('Space session restore requires attention', {
      level: 'warning', fingerprint: ['space-session-restore', decision.reason],
      tags: { component: 'space-session-restore', restoreOutcome: decision.reason }, extra: data,
    })
  })
}

export function reportSpaceSessionStorageFailure(operation: 'read' | 'write' | 'invalid'): void {
  withSentryMain(Sentry => Sentry.captureMessage('Space session association storage failed', {
    level: 'error', fingerprint: ['space-session-storage', operation],
    tags: { component: 'space-session-restore', operation },
  }))
}
