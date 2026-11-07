import type {
  BrowserShellSavedTabGroup,
  BrowserShellSavedTabGroupEnsureRequest,
} from '@shared/tabs/saved-tab-groups'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  isProjectFolderTabGroup,
  nativeTabGroupTitleProperties,
  type TabGroup,
} from '../groups/tab-groups'
import type { TabWorkspaceModel } from '../workspace/tab-workspace-model'

export interface RendererSavedProjectGroupSyncBinding {
  applyNativeTransaction: (
    transaction: BrowserShellElectronWebContentsTabTransaction,
  ) => unknown
  ensureSavedTabGroup: (
    request: BrowserShellSavedTabGroupEnsureRequest,
  ) => Promise<BrowserShellSavedTabGroup | null>
  /** null means a complete membership snapshot has not been accepted yet. */
  getAcceptedNativeGroupIds: () => readonly number[] | null
  subscribeAcceptedNativeGroups?: (listener: () => void) => () => void
  source: NativeBrowserShellTabsSource
  workspaceModel: Pick<TabWorkspaceModel, 'foldWorkspaceChange' | 'getLatest'>
}

/**
 * Synchronizes Radius project groups with the durable main-process saved-group
 * registry. Product metadata is folded into TabWorkspaceModel; native group
 * metadata is changed only through one Electron transaction.
 */
export class RendererSavedProjectGroupSyncService {
  private owner: object | null = null
  private binding: RendererSavedProjectGroupSyncBinding | null = null
  private generation = 0
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeNativeGroups: (() => void) | null = null
  private readonly signatures = new Map<string, string>()
  private readonly requests = new Map<string, object>()

  bind(owner: object, binding: RendererSavedProjectGroupSyncBinding): void {
    if (this.owner === owner && this.binding?.source === binding.source) {
      this.binding = binding
      this.sync(owner, this.generation)
      return
    }

    this.clear()
    this.owner = owner
    this.binding = binding
    this.generation += 1
    const generation = this.generation
    this.unsubscribeSource = binding.source.subscribe(() => {
      this.sync(owner, generation)
    })
    this.unsubscribeNativeGroups = binding.subscribeAcceptedNativeGroups?.(() => {
      this.sync(owner, generation)
    }) ?? null
    this.sync(owner, generation)
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.clear()
    this.owner = null
    this.binding = null
    this.generation += 1
    return true
  }

  private sync(owner: object, generation: number): void {
    const binding = this.currentBinding(owner, generation)
    if (!binding) return
    const projectGroups = binding.source.getSnapshot().tabGroups.filter(
      (group): group is TabGroup & { projectId: string } => (
        isProjectFolderTabGroup(group) && typeof group.projectId === 'string'
      ),
    )
    const liveProjectIds = new Set(projectGroups.map((group) => group.projectId))
    for (const projectId of this.signatures.keys()) {
      if (!liveProjectIds.has(projectId)) {
        this.signatures.delete(projectId)
        this.requests.delete(projectId)
      }
    }
    if (projectGroups.length === 0) return
    const acceptedNativeGroupIds = binding.getAcceptedNativeGroupIds()
    if (acceptedNativeGroupIds === null) return
    const liveNativeGroupIds = new Set(acceptedNativeGroupIds)

    const pinnedProjectGroups = projectGroups.filter((group) => group.pinned === true)
    for (const group of projectGroups) {
      const position = pinnedProjectGroups.findIndex(
        (candidate) => candidate.projectId === group.projectId,
      )
      const nativeGroupId = typeof group.nativeGroupId === 'number'
        && liveNativeGroupIds.has(group.nativeGroupId)
        ? group.nativeGroupId
        : null
      const localGroupId = nativeGroupId !== null
        ? nativeGroupId
        : typeof group.nativeGroupId === 'number' || group.tabIds.length === 0
          ? null
          : undefined
      const request: BrowserShellSavedTabGroupEnsureRequest = {
        ...(group.savedGroupId ? { id: group.savedGroupId } : {}),
        projectId: group.projectId,
        title: group.name,
        ...(group.color ? { color: group.color } : {}),
        pinned: group.pinned === true,
        ...(position >= 0 ? { position } : {}),
        ...(localGroupId !== undefined ? { localGroupId } : {}),
      }
      const signature = JSON.stringify(request)
      if (this.signatures.get(group.projectId) === signature) continue
      this.signatures.set(group.projectId, signature)
      const requestToken = {}
      this.requests.set(group.projectId, requestToken)
      void binding.ensureSavedTabGroup(request)
        .then((savedGroup) => {
          const current = this.currentBinding(owner, generation)
          if (!current || this.requests.get(group.projectId) !== requestToken) return
          if (!savedGroup) {
            this.signatures.delete(group.projectId)
            return
          }
          if (current.getAcceptedNativeGroupIds() === null) {
            // A compact mutation can invalidate membership while the save is
            // in flight. Retry when the next complete snapshot arrives,
            // before folding the saved ID would make native linking look done.
            this.signatures.delete(group.projectId)
            this.requests.delete(group.projectId)
            return
          }

          const latestGroups = current.workspaceModel.getLatest().groups as TabGroup[]
          const freshGroup = latestGroups.find((candidate) => (
            isProjectFolderTabGroup(candidate)
            && candidate.projectId === group.projectId
          ))
          if (!freshGroup) return

          if (freshGroup.savedGroupId !== savedGroup.id) {
            const nextGroups = latestGroups.map((candidate) => (
              isProjectFolderTabGroup(candidate)
              && candidate.projectId === group.projectId
                ? { ...candidate, savedGroupId: savedGroup.id }
                : candidate
            ))
            current.workspaceModel.foldWorkspaceChange(
              { groups: nextGroups },
              { source: 'radius', label: 'saved-project-group.link' },
            )
          }

          if (
            nativeGroupId === null
            || freshGroup.nativeGroupId !== nativeGroupId
            || group.savedGroupId === savedGroup.id
            || !current.getAcceptedNativeGroupIds()?.includes(nativeGroupId)
          ) return

          try {
            current.applyNativeTransaction({
              label: 'runtime.link-project-saved-tab-group',
              operations: [{
                type: 'updateTabGroup',
                groupId: nativeGroupId,
                properties: nativeTabGroupTitleProperties({
                  ...freshGroup,
                  savedGroupId: savedGroup.id,
                  nativeGroupId,
                }, latestGroups),
              }],
            })
          } catch (error) {
            console.warn('[browser-shell] failed to link native project group to saved group', error)
          }
        })
        .catch((error: unknown) => {
          if (!this.currentBinding(owner, generation)) return
          if (this.requests.get(group.projectId) === requestToken) {
            this.signatures.delete(group.projectId)
          }
          console.warn('[browser-shell] failed to sync project saved tab group', error)
        })
    }
  }

  private currentBinding(
    owner: object,
    generation: number,
  ): RendererSavedProjectGroupSyncBinding | null {
    return this.owner === owner && this.generation === generation
      ? this.binding
      : null
  }

  private clear(): void {
    this.unsubscribeSource?.()
    this.unsubscribeSource = null
    this.unsubscribeNativeGroups?.()
    this.unsubscribeNativeGroups = null
    this.signatures.clear()
    this.requests.clear()
  }
}

export const rendererSavedProjectGroupSyncService =
  new RendererSavedProjectGroupSyncService()
