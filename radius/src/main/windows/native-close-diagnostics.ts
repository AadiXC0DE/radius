import { quitDiagnosticAttributes } from '../lib/observability/quit-diagnostics'
import { traceClose } from './close-diagnostic-events'

const stages = new Set([
  'request', 'retry-pending', 'request-without-shell', 'cancelled-transaction-request',
  'shell-dispatch-beforeunload', 'shell-accepted', 'shell-vetoed', 'shell-cancelled',
  'shell-document-changed', 'shell-renderer-gone', 'cancelled-shell-reply-drained',
  'guest-pass-start', 'guest-check', 'guest-dispatch', 'guest-reply-accepted', 'guest-reply-rejected',
  'guest-document-changed', 'guest-pass-cancel', 'commit-without-guests', 'commit-all-guests-accepted',
  'close-event-veto', 'transaction-begin', 'transaction-cancel', 'application-transaction-cancel',
  'transaction-vote-accepted', 'transaction-commit', 'destructor',
  'requested', 'rejected-not-live-or-pending', 'rejected-no-owner', 'accepted-no-handler',
  'rejected-dead-prompt-owner', 'dispatch-beforeunload', 'beforeunload-reply',
  'foreign-beforeunload-reply', 'cancel-request', 'retired-cancelled-request', 'renderer-gone', 'unregister',
])

/** Native payloads are projected rather than forwarded: no URLs, titles or document contents. */
export function recordNativeCloseDiagnostic(value: unknown): void {
  if (!value || typeof value !== 'object') return
  const detail = value as Record<string, unknown>
  if ((detail.scope !== 'window' && detail.scope !== 'guest')
    || typeof detail.nativeStage !== 'string' || !stages.has(detail.nativeStage)) return
  traceClose('native', { ...quitDiagnosticAttributes(detail), scope: detail.scope, nativeStage: detail.nativeStage })
}
