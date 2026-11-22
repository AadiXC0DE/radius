import { clearTimeout, setTimeout } from 'node:timers'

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
  let cancelled = false
  const cancel = () => {
    if (cancelled) return
    cancelled = true
    clearTimeout(deadline)
    // The native ID fences a late disarm from cancelling a newer attempt.
    members.find(window => !window.isDestroyed())?.cancelWindowCloseTransaction?.(transaction)
  }
  // A missing reply is never an implicit yes. Abort the whole transaction,
  // keep all documents alive, and let native tombstones drain any late replies.
  // This bounds "Restarting…" without force-close or automatic renderer reload.
  const deadline = setTimeout(() => {
    cancel()
    console.warn('[window-close] Close vote deadline exceeded; cancelling without discarding windows.')
  }, timeoutMs)
  deadline.unref()
  return cancel
}
