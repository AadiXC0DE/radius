import { withSentryRenderer } from '@renderer/lib/observability/sentry-runtime'

const reported = new Set<string>()
/** One comparison per birth field. Never attach paths, labels, branches, seed
 * ids, URLs or chat content to telemetry. Later user changes are not failures. */
export function recordChatCreationSeedCheck(field: 'scope' | 'branch' | 'default-browser', matches: boolean | null): void {
  if (reported.has(field)) return
  reported.add(field)
  const result = matches === null ? 'unseeded' : matches ? 'matched' : 'changed'
  withSentryRenderer(Sentry => {
    Sentry.metrics?.count('chat.creation.seed_check', 1, { attributes: { field, result } })
    if (field === 'scope' && matches === false) Sentry.captureMessage('Chat creation workspace differs from its birth seed', {
      level: 'warning', tags: { component: 'chat-creation', field },
      fingerprint: ['chat-creation', 'workspace-seed-mismatch'],
    })
  })
}
