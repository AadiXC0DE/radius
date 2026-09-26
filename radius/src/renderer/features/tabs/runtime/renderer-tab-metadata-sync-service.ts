import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import {
  browserShellMetadataHasPersistentTabIdentity,
  browserShellMetadataWithTabExtras,
  browserShellTabExtrasFromMetadata,
  browserShellTabExtrasStore,
  resolveBrowserShellTabExtrasSync,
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
  revision: number
  signature: string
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
 * previous-snapshot cursor solely to decide which side changed, and fences
 * asynchronous metadata acknowledgements by owner, WebContents, and revision.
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
      const resolution = resolveBrowserShellTabExtrasSync(
        this.snapshots.get(tab.tabId),
        currentSnapshot,
        browserShellMetadataHasPersistentTabIdentity(currentMetadata),
      )
      this.snapshots.set(tab.tabId, currentSnapshot)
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
      const pendingCommit = this.commits.get(tab.tabId)
      if (
        pendingCommit
        && (
          pendingCommit.handle !== handle
          || (nextSerialized === currentSerialized && pendingCommit.signature !== nextSerialized)
        )
      ) {
        this.commits.delete(tab.tabId)
        this.cancelResync(tab.tabId)
      }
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
      if (nextSerialized !== JSON.stringify(tab.metadata ?? {})) {
        manager.updateObservedState(handle, { metadata: nextMetadata })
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
    if (previous?.handle === handle && previous.signature === signature) return
    const commitState: MetadataCommitState = {
      handle,
      revision: (previous?.revision ?? 0) + 1,
      signature,
    }
    this.commits.set(tabId, commitState)
    const commit = typeof handle.setMetadataAsync === 'function'
      ? handle.setMetadataAsync(metadata)
      : Promise.resolve(handle.setMetadata?.(metadata) !== false)
    void commit.then((metadataWasSet) => {
      if (
        !metadataWasSet
        || this.owner !== owner
        || this.source !== source
        || this.manager !== manager
        || this.commits.get(tabId) !== commitState
      ) return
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
      if (this.owner === owner && this.commits.get(tabId) === commitState) {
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
