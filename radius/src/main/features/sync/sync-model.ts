/** Per-field Lamport registers. Wall clocks never decide conflict winners. */
export type SyncValue = string | number | boolean | null | SyncValue[] | { [key: string]: SyncValue }
export type SyncValues = Record<string, SyncValue>
export type SyncCell = { counter: number; actor: string; value: SyncValue }
export type SyncMap = { version: 1; clock: number; cells: Record<string, SyncCell> }
export const emptySyncMap = (): SyncMap => ({ version: 1, clock: 0, cells: {} })
export const equalSyncValue = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
export function readSyncMap(map: SyncMap): SyncValues {
  return Object.fromEntries(Object.entries(map.cells).filter(([, cell]) => cell.value !== null).map(([key, cell]) => [key, cell.value]))
}

/** Only portable local bookmarks can be removed by a downloaded exclusion/deletion. */
export function syncApplyRemovalIds(local: SyncValues, values: SyncValues): string[] {
  return Object.keys(local).flatMap(key => {
    const id = key.match(/^([0-9a-f-]{36})\/title$/)?.[1]
    return id && local[`${id}/excluded`] !== true
      && (values[`${id}/excluded`] === true || values[`${id}/deleted`] === true) ? [id] : []
  })
}

/**
 * A native apply can survive without its following capture/save. Missing nodes
 * covered by its durable removal intent are downloaded changes, not local edits.
 * Keep still-present nodes in the baseline so a pre-apply crash can replay, and
 * keep all unrelated nodes so genuine offline removals still get tombstones.
 */
export function reconcileSyncApplyRemovals(before: SyncValues, local: SyncValues, removals: readonly string[] = []): SyncValues {
  const missing = new Set(removals.filter(id => !Object.hasOwn(local, `${id}/title`) && !Object.hasOwn(local, `${id}/excluded`)))
  if (missing.size === 0) return before
  return Object.fromEntries(Object.entries(before).filter(([key]) => !missing.has(key.split('/')[0])))
}

export function editSyncMap(map: SyncMap, before: SyncValues, after: SyncValues, actor: string): SyncMap {
  const result = structuredClone(map)
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (equalSyncValue(before[key], after[key])) continue
    if (key.endsWith('/deleted') && result.cells[key]?.value === true) continue
    result.cells[key] = { counter: ++result.clock, actor, value: after[key] ?? null }
    const bookmark = key.match(/^([0-9a-f-]{36})\/(?:title|excluded)$/)?.[1]
    if (bookmark && !Object.hasOwn(after, `${bookmark}/title`) && after[`${bookmark}/excluded`] !== true) {
      result.cells[`${bookmark}/deleted`] = { counter: ++result.clock, actor, value: true }
    }
  }
  return result
}
export function mergeSyncMaps(a: SyncMap, b: SyncMap): SyncMap {
  const cells = { ...a.cells }
  for (const [key, incoming] of Object.entries(b.cells)) {
    const existing = cells[key]
    // A deleted bookmark ID is never reused. Offline edits cannot resurrect it.
    const deleted = key.endsWith('/deleted') && (existing?.value === true || incoming.value === true)
    if (!existing || incoming.counter > existing.counter || (incoming.counter === existing.counter && incoming.actor > existing.actor)) cells[key] = incoming
    if (deleted) cells[key] = { ...cells[key], value: true }
  }
  return { version: 1, clock: Math.max(a.clock, b.clock), cells }
}
export function parseSyncMap(value: unknown): SyncMap {
  if (!value || typeof value !== 'object') throw new Error('Invalid encrypted sync document')
  const map = value as SyncMap
  if (map.version !== 1 || !Number.isSafeInteger(map.clock) || map.clock < 0 || !map.cells || typeof map.cells !== 'object' || Array.isArray(map.cells)
    || Object.keys(map.cells).length > 40_000) throw new Error('Invalid encrypted sync document')
  for (const [key, cell] of Object.entries(map.cells)) {
    if (!/^[a-zA-Z0-9_/:.-]{1,220}$/.test(key) || ['__proto__', 'constructor', 'prototype'].includes(key) || !cell || !Number.isSafeInteger(cell.counter) || cell.counter < 1 || cell.counter > map.clock
      || !/^[a-zA-Z0-9_-]{16,96}$/.test(cell.actor) || !Object.hasOwn(cell, 'value')) throw new Error('Invalid encrypted sync document')
  }
  return map
}
