/**
 * Handoff succeeds only when the native receipt contains every transferred
 * renderer handle. Existing destination tabs may be persistent profile
 * replicas; verifying a transfer must never close or replace them.
 */
export function verifyTearOutAdoption(
  snapshot: { ids: readonly number[] },
  adoptedTabIds: readonly number[],
): void {
  const liveIds = new Set(snapshot.ids)
  if (adoptedTabIds.length === 0 || !adoptedTabIds.every((id) => liveIds.has(id))) {
    throw new Error('Tear-out adoption snapshot is missing transferred tabs')
  }
}
