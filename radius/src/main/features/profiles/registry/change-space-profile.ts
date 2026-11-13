import type { BrowserShellProfileTabSessionSnapshot, BrowserShellProfileWindowSession } from '@shared/tabs/tab-session'

type Snapshot = BrowserShellProfileTabSessionSnapshot | null
export type MovedSpaceSession = { previousId: string; window: BrowserShellProfileWindowSession }

/** The caller flushes and closes live runtimes first. Only native tab snapshots
 * cross partitions: cookies, passwords and local storage remain with each Profile.
 * Destination-first writes keep the original sessions recoverable until the
 * catalog switch commits. A crash cannot leave the Space without a snapshot. */
export function commitSpaceProfileChange(input: {
  spaceId: string
  previousProfileId: string
  profileId: string
  windows: readonly BrowserShellProfileWindowSession[]
}, host: {
  read(profileId: string): Snapshot
  write(profileId: string, snapshot: Snapshot): boolean
  commitProfile(): void
}): MovedSpaceSession[] {
  const moved = input.windows.map(window => ({ previousId: window.id, window: {
    ...structuredClone(window),
    tabs: window.tabs.map(tab => { const copy = structuredClone(tab); delete copy.restoreToken; return copy }),
    groups: window.groups.map(group => { const copy = structuredClone(group); delete copy.savedGroupId; delete copy.nativeGroupId; return copy }),
    id: window.id.startsWith(`space:${encodeURIComponent(input.spaceId)}:`) ? window.id
      : `space:${encodeURIComponent(input.spaceId)}:migrated-${encodeURIComponent(window.id)}`,
  } }))
  const target = host.read(input.profileId)
  const incomingIds = new Set(moved.map(item => item.window.id))
  const targetWindows = [...(target?.windows ?? []).filter(window => !incomingIds.has(window.id)), ...moved.map(item => item.window)]
  // The native store's limit is 50; never let its normalizer silently drop tabs.
  if (targetWindows.length > 50) throw new Error('This Profile has too many saved windows. Close some windows before sharing its sign-ins.')
  if (moved.length && !host.write(input.profileId, {
    version: 3, windows: targetWindows, lastActiveWindowId: target?.lastActiveWindowId ?? moved[0].window.id,
  })) throw new Error('Could not save this Space’s tabs in the selected Profile. Its original tabs are preserved.')
  try { host.commitProfile() }
  catch (error) {
    // No intervening async work: restoring this exact pre-write destination is safe.
    if (moved.length && !host.write(input.profileId, target)) console.error('[spaces] Could not remove uncommitted destination snapshots')
    throw error
  }
  return moved
}
