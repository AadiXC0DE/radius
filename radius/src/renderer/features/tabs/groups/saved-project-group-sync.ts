import type {
  BrowserShellSavedTabGroup,
  BrowserShellSavedTabGroupEnsureRequest,
} from '../../../../shared/tabs/saved-tab-groups.ts'
import {
  isProjectFolderTabGroup,
  radiusGroupIdFromNativeGroupMetadata,
  type NativeTabGroupSnapshot,
  type TabGroup,
} from './tab-groups.ts'

/** An unmodified delivered native receipt, never a product-derived group list. */
export type SavedProjectGroupNativeSnapshot = {
  revision: number
  membershipComplete: boolean
  validation: { valid: boolean }
  groups: readonly NativeTabGroupSnapshot[]
  states: readonly { id: number; groupId?: number | null }[]
}

type CurrentState = {
  groups: readonly TabGroup[]
  nativeSnapshot: SavedProjectGroupNativeSnapshot | null
  acceptedRevision: number
}

export type SavedProjectGroupNativeLink = {
  group: TabGroup
  groups: readonly TabGroup[]
  nativeGroupId: number
  anchorTabId: number
  expectedRevision: number
}

type SyncOptions = {
  signatures: Map<string, string>
  getCurrentState: () => CurrentState
  ensureSavedTabGroup: (request: BrowserShellSavedTabGroupEnsureRequest) => Promise<BrowserShellSavedTabGroup | null>
  foldGroups: (groups: TabGroup[]) => void
  linkNativeGroup: (link: SavedProjectGroupNativeLink) => boolean
  onError: (phase: 'ensure' | 'link', error: unknown) => void
}

function currentNativeSnapshot(state: CurrentState): SavedProjectGroupNativeSnapshot | null {
  const snapshot = state.nativeSnapshot
  return snapshot?.membershipComplete === true &&
    snapshot.validation.valid &&
    snapshot.revision >= state.acceptedRevision
    ? snapshot
    : null
}

function nativeGroupForProject(
  group: TabGroup,
  snapshot: SavedProjectGroupNativeSnapshot,
): NativeTabGroupSnapshot | undefined {
  if (typeof group.nativeGroupId !== 'number') return undefined
  return snapshot.groups.find((nativeGroup) => {
    if (Number(nativeGroup.groupId ?? nativeGroup.id) !== group.nativeGroupId) return false
    const identity = radiusGroupIdFromNativeGroupMetadata(nativeGroup.metadata)
    return identity === null || identity === group.id
  })
}

function nativeSavedGroupId(group: NativeTabGroupSnapshot): unknown {
  return (group.metadata as { radius?: { group?: { savedGroupId?: unknown } } } | null)
    ?.radius?.group?.savedGroupId
}

/**
 * Persist product attributes using the already delivered native membership.
 * Snapshot revisions wake the caller, but unchanged requests never repeat IPC.
 */
export async function syncSavedProjectGroups(options: SyncOptions): Promise<void> {
  const { signatures, getCurrentState, ensureSavedTabGroup, foldGroups, linkNativeGroup, onError } = options
  const current = getCurrentState()
  const snapshot = currentNativeSnapshot(current)
  // A compact mutation ACK can precede its full snapshot. Do not interpret
  // missing/stale native truth as an instruction to unlink a saved group.
  if (!snapshot) return

  const projectGroups = current.groups.filter(isProjectFolderTabGroup)
  const liveProjectIds = new Set(projectGroups.map((group) => group.projectId))
  for (const projectId of signatures.keys()) {
    if (!liveProjectIds.has(projectId)) signatures.delete(projectId)
  }
  const pinnedProjectGroups = projectGroups.filter((group) => group.pinned === true)

  await Promise.all(projectGroups.map(async (group) => {
    const projectId = group.projectId
    if (!projectId) return
    const position = pinnedProjectGroups.findIndex((candidate) => candidate.projectId === projectId)
    const nativeGroupId = typeof group.nativeGroupId === 'number' && nativeGroupForProject(group, snapshot)
      ? group.nativeGroupId
      : null
    const localGroupId = nativeGroupId !== null
      ? nativeGroupId
      : typeof group.nativeGroupId === 'number' || group.tabIds.length === 0
        ? null
        : undefined
    const request = {
      ...(group.savedGroupId ? { id: group.savedGroupId } : {}),
      projectId,
      title: group.name,
      ...(group.color ? { color: group.color } : {}),
      pinned: group.pinned === true,
      ...(position >= 0 ? { position } : {}),
      ...(localGroupId !== undefined ? { localGroupId } : {}),
    }
    const signature = JSON.stringify(request)
    if (signatures.get(projectId) === signature) return
    signatures.set(projectId, signature)
    const retryOnNextChange = () => {
      if (signatures.get(projectId) === signature) signatures.delete(projectId)
    }

    let savedGroup: BrowserShellSavedTabGroup | null
    try {
      savedGroup = await ensureSavedTabGroup(request)
    } catch (error) {
      retryOnNextChange()
      onError('ensure', error)
      return
    }
    if (signatures.get(projectId) !== signature) return
    if (!savedGroup) {
      retryOnNextChange()
      return
    }
    const groupsWithSavedIdentity = getCurrentState().groups.map((candidate) => {
      if (!isProjectFolderTabGroup(candidate) || candidate.projectId !== projectId) return candidate
      return candidate.savedGroupId === savedGroup.id
        ? candidate
        : { ...candidate, savedGroupId: savedGroup.id }
    })
    foldGroups(groupsWithSavedIdentity)

    // The ensure IPC can span several native commits. Re-read the project
    // record and native receipt, then let expectedRevision fence the write in
    // native code too. A replacement group must never inherit stale identity.
    const fresh = getCurrentState()
    const freshGroup = fresh.groups.find((candidate) =>
      isProjectFolderTabGroup(candidate) && candidate.projectId === projectId)
    if (!freshGroup || nativeGroupId === null || freshGroup.nativeGroupId !== nativeGroupId) return
    const freshSnapshot = currentNativeSnapshot(fresh)
    if (!freshSnapshot) {
      retryOnNextChange()
      return
    }
    const freshNativeGroup = nativeGroupForProject(freshGroup, freshSnapshot)
    if (!freshNativeGroup) {
      retryOnNextChange()
      return
    }
    if (nativeSavedGroupId(freshNativeGroup) === savedGroup.id) return
    const anchorTabId = freshGroup.tabIds[0]
    // A preserved empty group has no live anchor to stamp; its saved
    // attributes are synchronized already. Do not retry every native commit.
    if (typeof anchorTabId !== 'number') return
    if (!freshSnapshot.states.some((state) =>
      state.id === anchorTabId && state.groupId === nativeGroupId)) {
      retryOnNextChange()
      return
    }
    try {
      const linked = linkNativeGroup({
        group: { ...freshGroup, savedGroupId: savedGroup.id, nativeGroupId },
        groups: fresh.groups,
        nativeGroupId,
        anchorTabId,
        expectedRevision: freshSnapshot.revision,
      })
      if (!linked) retryOnNextChange()
    } catch (error) {
      retryOnNextChange()
      onError('link', error)
    }
  }))
}
