export type PendingActiveTabIntent = {
  targetTabId: number
  expiresAtMs: number
}

export function targetActiveTabIdForPendingIntent(
  pending: PendingActiveTabIntent | null,
  liveTabIds: Iterable<number>,
  nowMs: number,
): number | null {
  if (!pending || nowMs > pending.expiresAtMs) return null

  for (const tabId of liveTabIds) {
    if (tabId === pending.targetTabId) return pending.targetTabId
  }
  return null
}
