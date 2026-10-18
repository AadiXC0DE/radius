/**
 * Reconciliation of per-tab chat host state against the live tab set.
 *
 * Per-tab state (`tabExtrasById`, `activeConversationIdByBrowserTabId`) is
 * keyed by browser tab id and persisted in localStorage. Normal tab closes
 * clean their key up through the tab-destroyed hook; keys for tabs that
 * disappeared while the app was not running (a crash, a window closed with
 * the app, a tab that restore did not bring back) never get that hook. On the
 * unified fork ids are never reused, so such keys can only leak, never
 * collide; this prune is therefore a debugging measure first: every drop is
 * recorded with its reason so a restore test can prove nothing live was
 * touched, and only then is it a cleanup.
 */

export type PersistedTabStatePruneDrop = {
  browserTabId: number
  reason: 'not-live'
  hadExtras: boolean
  hadActiveConversation: boolean
}

export type PersistedTabStatePrunePlan = {
  drop: PersistedTabStatePruneDrop[]
  kept: number[]
  liveCount: number
  windowCount: number
}

export type PersistedTabStatePruneRecord = PersistedTabStatePrunePlan & {
  at: number
  /** Ids that were live but had no persisted state; informational. */
  liveWithoutState: number[]
}

declare global {
  interface Window {
    __radiusChatHostTabStatePrunes?: readonly PersistedTabStatePruneRecord[]
  }
}

const records: PersistedTabStatePruneRecord[] = []

export function planPersistedTabStatePrune(input: {
  extrasTabIds: Iterable<number>
  activeConversationTabIds: Iterable<number>
  liveTabIds: Iterable<number>
  persistedTabIds?: Iterable<number>
  windowCount: number
}): PersistedTabStatePrunePlan {
  const live = new Set<number>()
  for (const id of input.liveTabIds) if (Number.isSafeInteger(id)) live.add(id)
  const retained = new Set([...live, ...(input.persistedTabIds ?? [])])
  const extras = new Set<number>()
  for (const id of input.extrasTabIds) if (Number.isSafeInteger(id)) extras.add(id)
  const active = new Set<number>()
  for (const id of input.activeConversationTabIds) if (Number.isSafeInteger(id)) active.add(id)

  const drop: PersistedTabStatePruneDrop[] = []
  const kept: number[] = []
  for (const id of new Set([...extras, ...active])) {
    if (retained.has(id)) {
      kept.push(id)
      continue
    }
    drop.push({
      browserTabId: id,
      reason: 'not-live',
      hadExtras: extras.has(id),
      hadActiveConversation: active.has(id),
    })
  }
  drop.sort((left, right) => left.browserTabId - right.browserTabId)
  kept.sort((left, right) => left - right)
  return { drop, kept, liveCount: live.size, windowCount: input.windowCount }
}

export function recordPersistedTabStatePrune(record: PersistedTabStatePruneRecord): void {
  records.push(record)
  if (records.length > 50) records.shift()
  if (typeof window !== 'undefined') window.__radiusChatHostTabStatePrunes = records
  if (record.drop.length > 0) {
    console.info('[chat-host] pruned per-tab state for tabs that are not live', {
      dropped: record.drop,
      kept: record.kept.length,
      live: record.liveCount,
      windows: record.windowCount,
    })
  }
}

export function getPersistedTabStatePrunes(): readonly PersistedTabStatePruneRecord[] {
  return records
}

/** Test hook. */
export function resetPersistedTabStatePrunes(): void {
  records.length = 0
}
