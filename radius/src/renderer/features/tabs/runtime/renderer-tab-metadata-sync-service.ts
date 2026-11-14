import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { recordChatDeliveryDiagnostic } from '@shared/observability/chat-delivery-diagnostics'
import {
  browserShellMetadataHasPersistentTabIdentity,
  browserShellMetadataWithTabExtras,
  browserShellTabExtrasEqual,
  browserShellTabExtrasFromMetadata,
  browserShellTabExtrasStore,
  resolveBrowserShellTabExtrasSync,
  tabExtrasHaveOnlyProfile,
  type BrowserShellTabExtras,
  type BrowserShellTabExtrasState,
  type BrowserShellTabExtrasSyncSnapshot,
} from '@renderer/features/tabs/state/tab-extras-store'
import type { WebContentsHandle, WebContentsObservedState } from './tab-manager'

type TabMetadataSyncSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

type TabMetadataSyncManager = {
  updateObservedState: (webContents: WebContentsHandle, state: WebContentsObservedState) => void
}

type MetadataCapableWebContents = WebContentsHandle & {
  readonly metadata?: unknown
  setMetadata?: (metadata: unknown) => boolean
  setMetadataAsync?: (metadata: unknown) => Promise<boolean>
}

interface MetadataCommitState {
  handle: MetadataCapableWebContents
  signature: string
  extras: BrowserShellTabExtras | undefined
  pending: boolean
  echoObserved: boolean
  acceptingEchoes: boolean
}

export interface RendererTabMetadataSyncDependencies {
  extras: {
    getSnapshot: () => BrowserShellTabExtrasState
    replacePersistedExtras: (tabId: number, extras: BrowserShellTabExtras) => BrowserShellTabExtras
    subscribe: (listener: () => void) => () => void
  }
  isClosing: (tabId: number) => boolean
  timers: {
    clearTimeout: (handle: unknown) => void
    setTimeout: (callback: () => void, delayMs: number) => unknown
  }
  warn: (message: string, error: unknown) => void
}

const DEFAULT_DEPENDENCIES: RendererTabMetadataSyncDependencies = {
  extras: browserShellTabExtrasStore,
  isClosing: () => false,
  timers: {
    clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
    setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  },
  warn: (message, error) => console.warn(message, error),
}

/**
 * Reconciles Radius tab extras with Electron-owned persistent tab metadata.
 *
 * Electron remains authoritative for persistent identity. The service keeps a
 * previous-snapshot cursor to import external edits. Our own write echoes are
 * acknowledgements, not new edits. Only one write per holder may be in flight;
 * subsequent edits are coalesced from the latest extras after it completes.
 */
export class RendererTabMetadataSyncService {
  private owner: object | null = null
  private source: TabMetadataSyncSource | null = null
  private manager: TabMetadataSyncManager | null = null
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeExtras: (() => void) | null = null
  private readonly snapshots = new Map<number, BrowserShellTabExtrasSyncSnapshot>()
  private readonly resyncTimers = new Map<number, unknown>()
  private readonly commits = new Map<number, MetadataCommitState>()
  private reconciling = false
  private reconcilePending = false

  private readonly dependencies: RendererTabMetadataSyncDependencies

  constructor(dependencies: Partial<RendererTabMetadataSyncDependencies> = {}) {
    this.dependencies = {
      ...DEFAULT_DEPENDENCIES,
      ...dependencies,
      extras: dependencies.extras ?? DEFAULT_DEPENDENCIES.extras,
      timers: {
        ...DEFAULT_DEPENDENCIES.timers,
        ...dependencies.timers,
      },
    }
  }

  bind(owner: object, source: TabMetadataSyncSource, manager: TabMetadataSyncManager): void {
    if (this.owner !== owner || this.source !== source || this.manager !== manager) {
      this.stop()
      this.owner = owner
      this.source = source
      this.manager = manager
      this.unsubscribeSource = source.subscribe(this.reconcile)
      this.unsubscribeExtras = this.dependencies.extras.subscribe(this.reconcile)
    }
    this.reconcile()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly reconcile = (): void => {
    if (this.reconciling) {
      this.reconcilePending = true
      return
    }
    this.reconciling = true
    try {
      do {
        this.reconcilePending = false
        this.reconcileOnce()
      } while (this.reconcilePending)
    } finally {
      this.reconciling = false
    }
  }

  private reconcileOnce(): void {
    const owner = this.owner
    const source = this.source
    const manager = this.manager
    if (!owner || !source || !manager) return
    const sourceSnapshot = source.getSnapshot()
    const extrasById = this.dependencies.extras.getSnapshot()
    const liveTabIds = new Set<number>()
    const persistentGroupIdByTabId = new Map<number, string>()
    for (const group of sourceSnapshot.tabGroups) {
      if (group.pinned !== true) continue
      for (const tabId of group.tabIds) persistentGroupIdByTabId.set(tabId, group.id)
    }

    for (const tab of sourceSnapshot.tabs) {
      if (this.dependencies.isClosing(tab.tabId)) continue
      liveTabIds.add(tab.tabId)
      const handle = sourceSnapshot.getWebContentsById(tab.tabId) as MetadataCapableWebContents | null
      if (!handle || handle.isDestroyed || typeof handle.setMetadata !== 'function') continue

      let currentMetadata = tab.metadata
      try {
        if (handle.metadata !== undefined) currentMetadata = handle.metadata
      } catch {
        // Preserve the accepted renderer projection if the holder races close.
      }
      const currentSnapshot = {
        metadataExtras: browserShellTabExtrasFromMetadata(currentMetadata),
        storedExtras: extrasById[tab.tabId],
      }
      const pendingCommit = this.commits.get(tab.tabId)
      if (pendingCommit && pendingCommit.handle !== handle) {
        this.commits.delete(tab.tabId)
        this.cancelResync(tab.tabId)
      }
      const isWriteEcho = pendingCommit?.handle === handle
        && pendingCommit.acceptingEchoes
        && browserShellTabExtrasEqual(pendingCommit.extras, currentSnapshot.metadataExtras)
      if (isWriteEcho) pendingCommit.echoObserved = true
      const resolution = resolveBrowserShellTabExtrasSync(
        this.snapshots.get(tab.tabId),
        currentSnapshot,
        browserShellMetadataHasPersistentTabIdentity(currentMetadata),
        isWriteEcho,
      )
      if (!this.snapshots.has(tab.tabId) && currentSnapshot.metadataExtras?.projectPath
        && tabExtrasHaveOnlyProfile(currentSnapshot.storedExtras)) {
        const metadataMatches = resolution.effectiveExtras?.projectPath === currentSnapshot.metadataExtras.projectPath
        recordChatDeliveryDiagnostic(metadataMatches ? 'workspace.resolved' : 'workspace.binding_mismatch', {
          browserTabId: tab.tabId, entryPoint: 'tab-metadata-sync', workspaceSource: 'native',
          workspaceKind: currentSnapshot.metadataExtras.workspaceKind ?? 'project',
          reason: 'initial-workspace-seed', metadataMatches,
        })
      }
      // Importing a native change also advances the stored side of the cursor.
      // Otherwise its synchronous notification looks like a new local edit.
      this.snapshots.set(tab.tabId, {
        ...currentSnapshot,
        storedExtras: resolution.replaceStoredExtras
          ? currentSnapshot.metadataExtras
          : currentSnapshot.storedExtras,
      })
      if (resolution.replaceStoredExtras) {
        this.dependencies.extras.replacePersistedExtras(
          tab.tabId,
          currentSnapshot.metadataExtras ?? {},
        )
      }

      const nextMetadata = browserShellMetadataWithTabExtras(
        currentMetadata,
        resolution.effectiveExtras,
        tab.pinned,
        persistentGroupIdByTabId.get(tab.tabId),
      )
      const nextSerialized = JSON.stringify(nextMetadata)
      const currentSerialized = JSON.stringify(currentMetadata ?? {})
      if (nextSerialized !== currentSerialized) {
        this.commitMetadata(
          owner,
          source,
          manager,
          tab.tabId,
          handle,
          nextMetadata,
          nextSerialized,
        )
      }
      if (currentSerialized !== JSON.stringify(tab.metadata ?? {})) {
        // Project only observed native state. Desired metadata is not a native
        // snapshot and must not compete with the lifecycle transaction.
        manager.updateObservedState(handle, { metadata: currentMetadata })
      }
    }

    for (const tabId of this.snapshots.keys()) {
      if (liveTabIds.has(tabId)) continue
      this.snapshots.delete(tabId)
      this.cancelResync(tabId)
      this.commits.delete(tabId)
    }
  }

  private commitMetadata(
    owner: object,
    source: TabMetadataSyncSource,
    manager: TabMetadataSyncManager,
    tabId: number,
    handle: MetadataCapableWebContents,
    metadata: unknown,
    signature: string,
  ): void {
    const previous = this.commits.get(tabId)
    if (previous?.handle === handle && previous.pending) return
    if (previous?.handle === handle && previous.signature === signature && !previous.echoObserved) return
    const commitState: MetadataCommitState = {
      handle,
      signature,
      extras: browserShellTabExtrasFromMetadata(metadata),
      pending: true,
      echoObserved: false,
      acceptingEchoes: true,
    }
    this.commits.set(tabId, commitState)
    const commit = typeof handle.setMetadataAsync === 'function'
      ? handle.setMetadataAsync(metadata)
      : Promise.resolve(handle.setMetadata?.(metadata) !== false)
    void commit.then((metadataWasSet) => {
      commitState.pending = false
      if (!metadataWasSet) {
        if (this.owner === owner && !handle.isDestroyed && !this.dependencies.isClosing(tabId)) {
          recordChatDeliveryDiagnostic('metadata.failed', { browserTabId: tabId, reason: 'rejected' })
        }
        if (this.commits.get(tabId) === commitState) this.commits.delete(tabId)
        return
      }
      if (
        this.owner !== owner
        || this.source !== source
        || this.manager !== manager
        || this.commits.get(tabId) !== commitState
      ) return
      // Re-read the latest desired extras; never replay the captured payload.
      this.reconcile()
      // The holder may emit both a native observation and a delayed mutation
      // acknowledgement. Protect through completion, then allow a later native
      // operation to legitimately return to the same metadata value.
      commitState.acceptingEchoes = false
      if (this.commits.get(tabId) !== commitState) return
      this.cancelResync(tabId)
      const timer = this.dependencies.timers.setTimeout(() => {
        this.resyncTimers.delete(tabId)
        if (
          this.owner !== owner
          || this.source !== source
          || this.manager !== manager
          || this.commits.get(tabId) !== commitState
        ) return
        const liveHandle = source.getSnapshot().getWebContentsById(tabId) as MetadataCapableWebContents | null
        if (!liveHandle || liveHandle !== handle || liveHandle.isDestroyed) return
        try {
          if (liveHandle.metadata !== undefined) {
            manager.updateObservedState(liveHandle, { metadata: liveHandle.metadata })
          }
        } catch {
          // The holder may close between identity validation and metadata read.
        }
      }, 50)
      this.resyncTimers.set(tabId, timer)
    }).catch((error: unknown) => {
      commitState.pending = false
      if (this.owner === owner && this.commits.get(tabId) === commitState) {
        if (!handle.isDestroyed && !this.dependencies.isClosing(tabId)) {
          recordChatDeliveryDiagnostic('metadata.failed', { browserTabId: tabId, reason: 'exception' })
        }
        this.commits.delete(tabId)
        this.dependencies.warn('[browser-shell] failed to synchronize persistent tab metadata', error)
      }
    })
  }

  private cancelResync(tabId: number): void {
    const timer = this.resyncTimers.get(tabId)
    if (timer !== undefined) this.dependencies.timers.clearTimeout(timer)
    this.resyncTimers.delete(tabId)
  }

  private stop(): void {
    this.unsubscribeSource?.()
    this.unsubscribeExtras?.()
    this.unsubscribeSource = null
    this.unsubscribeExtras = null
    for (const tabId of this.resyncTimers.keys()) this.cancelResync(tabId)
    this.snapshots.clear()
    this.commits.clear()
    this.owner = null
    this.source = null
    this.manager = null
    this.reconciling = false
    this.reconcilePending = false
  }
}
