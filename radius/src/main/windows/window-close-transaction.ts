import { traceClose } from './close-diagnostic-events'
import { clearTimeout, setTimeout } from 'node:timers'
import { trackWindowCloseTransaction, windowUnloadPrompts } from './window-close-stall'

type WindowCloseParticipant = {
  id: number
  isDestroyed(): boolean
  beginWindowCloseTransaction?(windowIds: number[]): number
  cancelWindowCloseTransaction?(transactionId: number): void
}

/** Collect real native votes without destroying early yes voters. Presentation
 * hosts are excluded by the caller: they close after their backing members. */
export function beginWindowCloseTransaction(
  windows: readonly WindowCloseParticipant[],
  timeoutMs = 120_000,
): () => void {
  const members = windows.filter(window => !window.isDestroyed())
  const first = members[0]
  if (!first) return () => {}
  const begin = first.beginWindowCloseTransaction
  if (typeof begin !== 'function' || !members.every(window => typeof window.beginWindowCloseTransaction === 'function'
    && typeof window.cancelWindowCloseTransaction === 'function')) {
    throw new Error('Safe multiwindow quit requires Electron window-close transactions.')
  }
  const transaction = begin.call(first, members.map(window => window.id))
  if (!transaction) throw new Error('A previous native close decision is still pending. Recover that window before retrying.')
  const untrack = trackWindowCloseTransaction(members.map(window => window.id))
  const started = Date.now()
  const report = (reason: string, pending: boolean) => {
    for (const member of members) traceClose('transaction', { transactionId: transaction, windowId: member.id,
      reason, pending, elapsedMs: Date.now() - started, timeoutMs,
      windowPrompts: windowUnloadPrompts(member.id).window, tabPrompts: windowUnloadPrompts(member.id).tab })
  }
  report('started', true)
  let cancelled = false
  let deadline: ReturnType<typeof setTimeout>
  const cancel = (reason = 'application-cancel') => {
    if (cancelled) return
    report(reason, false)
    cancelled = true
    clearTimeout(deadline)
    untrack()
    // The native ID fences a late disarm from cancelling a newer attempt.
    members.find(window => !window.isDestroyed())?.cancelWindowCloseTransaction?.(transaction)
  }
  // A missing reply is never an implicit yes. Abort the whole transaction,
  // keep all documents alive, and let native tombstones drain any late replies.
  // This bounds "Restarting…" without force-close or automatic renderer reload.
  const watch = (delayMs = timeoutMs) => {
    deadline = setTimeout(() => {
      if (cancelled) return
      const questions = members.filter(window => !window.isDestroyed()).map(window => windowUnloadPrompts(window.id))
      // A real, visible beforeunload question is never a missing reply. An
      // answer on any participant gives the remaining quorum a fresh interval.
      if (questions.some(question => question.window > 0)) { report('visible-prompt', true); watch(); return }
      const quietMs = Date.now() - Math.max(started, ...questions.map(question => question.answeredAt ?? started))
      if (quietMs < timeoutMs) { report('prompt-answer-grace', true); watch(timeoutMs - quietMs); return }
      cancel('missing-vote-timeout')
      console.warn('[window-close] Close vote deadline exceeded; cancelling without discarding windows.')
    }, delayMs)
    deadline.unref()
  }
  watch()
  return () => cancel()
}
