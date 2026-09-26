import { agentTabsOwnershipStore } from '../agent-tabs/agent-tabs-ownership-store'
import {
  projectNativeTabSessionSnapshot,
  serializeTabGroupsSnapshot,
  tabMetadataWithChatRestore,
  type PersistedTabChatRestoreMetadata,
  type PersistedTabGroupsSnapshot,
} from '../groups/tab-groups'
import type { TabSlotsState } from '../lib/tab-slots'
import type { BrowserTab } from './browser-tab-model'
import type { NativeBrowserShellTabsSource } from '@renderer/features/native-shell/native-browser-shell-tabs-source'
import { metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl } from '@shared/internal-pages/urls'
import type { WebContentsHandle } from './tab-manager'
import { navigationHistorySnapshotForWebContents } from './tab-navigation-history'

const TAB_SESSION_SAVE_DEBOUNCE_MS = 350

function persistentTabMarkerId(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== 'object') return null
  const marker = (metadata as { electronPersistentTab?: unknown }).electronPersistentTab
  if (!marker || typeof marker !== 'object') return null
  const id = (marker as { id?: unknown }).id
  return typeof id === 'string' && id.length > 0 ? id : null
}

type TabSessionSource = Pick<NativeBrowserShellTabsSource, 'getSnapshot' | 'subscribe'>

export interface RendererTabSessionPersistenceBinding {
  getTabChatRestoreMetadata?: (
    tab: BrowserTab,
  ) => PersistedTabChatRestoreMetadata | null | undefined
  offTheRecord: boolean
}

interface AgentOwnershipSource {
  getVersion: () => number
  ownedTabIds: () => Set<number>
  subscribe: (listener: () => void) => () => void
}

export interface RendererTabSessionPersistenceDependencies {
  agentOwnership: AgentOwnershipSource
  clearTimer: (timer: ReturnType<typeof globalThis.setTimeout>) => void
  completeFlush: (requestId: string, ok: boolean) => void
  getCurrentWindowSnapshot: (
    anchor?: WebContentsHandle,
  ) => BrowserShellElectronWebContentsCurrentWindowSnapshot
  saveSnapshot: (snapshot: PersistedTabGroupsSnapshot) => Promise<boolean>
  scheduleTimer: (
    callback: () => void,
    delayMs: number,
  ) => ReturnType<typeof globalThis.setTimeout>
  subscribeFlush: (listener: (requestId: string) => void) => (() => void) | null
}

const DEFAULT_DEPENDENCIES: RendererTabSessionPersistenceDependencies = {
  agentOwnership: agentTabsOwnershipStore,
  clearTimer: (timer) => globalThis.clearTimeout(timer),
  completeFlush: (requestId, ok) => {
    window.browserShell?.completeTabSessionFlush?.(requestId, ok)
  },
  getCurrentWindowSnapshot: (anchor) => {
    if (!window.webContents?.getCurrentWindowSnapshot) {
      throw new Error('[browser-shell] native tab snapshot API is unavailable')
    }
    return window.webContents.getCurrentWindowSnapshot(anchor)
  },
  saveSnapshot: async (snapshot) => {
    if (typeof window.browserShell?.saveTabSession !== 'function') {
      throw new Error('[browser-shell] required native tab session persistence API is unavailable')
    }
    return window.browserShell.saveTabSession(snapshot)
  },
  scheduleTimer: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  subscribeFlush: (listener) => (
    window.browserShell?.onFlushTabSession?.(listener) ?? null
  ),
}

/** Owns debounced native tab-session persistence and flush acknowledgements. */
export class RendererTabSessionPersistenceService {
  private owner: object | null = null
  private source: TabSessionSource | null = null
  private binding: RendererTabSessionPersistenceBinding | null = null
  private unsubscribeSource: (() => void) | null = null
  private unsubscribeOwnership: (() => void) | null = null
  private unsubscribeFlush: (() => void) | null = null
  private timer: ReturnType<typeof globalThis.setTimeout> | null = null
  private lastScheduleSignature: string | null = null

  constructor(private readonly dependencies = DEFAULT_DEPENDENCIES) {}

  bind(
    owner: object,
    source: TabSessionSource,
    binding: RendererTabSessionPersistenceBinding,
  ): void {
    const restart = this.owner !== owner ||
      this.source !== source ||
      this.binding?.offTheRecord !== binding.offTheRecord
    const resolverChanged = this.binding?.getTabChatRestoreMetadata !==
      binding.getTabChatRestoreMetadata
    if (restart) {
      this.stop()
      this.owner = owner
      this.source = source
      this.binding = binding
      if (!binding.offTheRecord) {
        this.unsubscribeSource = source.subscribe(this.handleSourceOrOwnershipChange)
        this.unsubscribeOwnership = this.dependencies.agentOwnership.subscribe(
          this.handleSourceOrOwnershipChange,
        )
        this.unsubscribeFlush = this.dependencies.subscribeFlush(this.handleFlush)
      }
      this.handleSourceOrOwnershipChange()
      return
    }

    this.binding = binding
    if (resolverChanged) this.scheduleSave()
    this.handleSourceOrOwnershipChange()
  }

  release(owner: object): boolean {
    if (this.owner !== owner) return false
    this.stop()
    return true
  }

  private readonly handleSourceOrOwnershipChange = (): void => {
    if (this.binding?.offTheRecord) return
    const sourceSnapshot = this.source?.getSnapshot()
    // Persistent markers can arrive after the tab's structural revision. Save
    // that receipt too, so restoring a window keeps the native tab identities.
    const markerSignature = sourceSnapshot?.tabs.map((tab) => (
      [tab.tabId, persistentTabMarkerId(tab.metadata)]
    ))
    const signature = sourceSnapshot
      ? JSON.stringify([sourceSnapshot.ready, sourceSnapshot.workspaceRevision,
          this.dependencies.agentOwnership.getVersion(), markerSignature])
      : null
    if (signature === this.lastScheduleSignature) return
    this.lastScheduleSignature = signature
    this.scheduleSave()
  }

  private scheduleSave(): void {
    if (this.binding?.offTheRecord || !this.source) return
    this.cancelScheduledSave()
    this.timer = this.dependencies.scheduleTimer(() => {
      this.timer = null
      void this.saveCurrent().catch((error) => {
        console.warn('[browser-shell] failed to persist debounced tab session snapshot', error)
      })
    }, TAB_SESSION_SAVE_DEBOUNCE_MS)
  }

  private readonly handleFlush = (requestId: string): void => {
    this.cancelScheduledSave()
    void this.saveCurrent()
      .then((ok) => {
        this.dependencies.completeFlush(requestId, ok)
      })
      .catch((error) => {
        console.warn('[browser-shell] failed to flush tab session snapshot', error)
        this.dependencies.completeFlush(requestId, false)
      })
  }

  private async saveCurrent(): Promise<boolean> {
    const source = this.source
    const binding = this.binding
    if (!source || !binding || binding.offTheRecord) return false
    const sourceSnapshot = source.getSnapshot()
    if (!sourceSnapshot.ready) return false

    let nativeSnapshot: BrowserShellElectronWebContentsCurrentWindowSnapshot
    try {
      const activeWebContents = sourceSnapshot.activeTabId === null
        ? null
        : sourceSnapshot.getWebContentsById(sourceSnapshot.activeTabId)
      nativeSnapshot = this.dependencies.getCurrentWindowSnapshot(activeWebContents ?? undefined)
    } catch (error) {
      console.error('[browser-shell] refused to persist without a native tab snapshot', error)
      return false
    }

    const nativeHandleById = new Map(nativeSnapshot.handles.map((handle) => [handle.id, handle]))
    const productTabs = sourceSnapshot.tabs.map((tab) => {
      const chatRestore = binding.getTabChatRestoreMetadata?.(tab) ?? undefined
      const metadata = tabMetadataWithChatRestore(tab.metadata, chatRestore)
      const nativeHandle = nativeHandleById.get(tab.tabId)
      const navigationHistory = nativeHandle
        ? navigationHistorySnapshotForWebContents(nativeHandle)
        : tab.navigationHistory
      return {
        ...tab,
        navigationHistory,
        metadata: metadataWithRadiusCoreSurfaceInstanceForInternalPageUrl(metadata, tab.url),
      }
    })
    const excludedTabIds = this.dependencies.agentOwnership.ownedTabIds()
    const projection = projectNativeTabSessionSnapshot(
      {
        ids: nativeSnapshot.ids,
        activeTabId: nativeSnapshot.activeTabId,
        states: nativeSnapshot.states,
        groups: nativeSnapshot.groups,
        layout: nativeSnapshot.layout as TabSlotsState,
        validation: nativeSnapshot.validation,
      },
      productTabs,
      sourceSnapshot.tabGroups,
      { excludeTabIds: excludedTabIds },
    )
    if (!projection.ok) {
      console.error('[browser-shell] refused to persist an incomplete native tab snapshot', {
        issues: projection.issues,
        revision: nativeSnapshot.revision,
      })
      return false
    }

    return this.dependencies.saveSnapshot(serializeTabGroupsSnapshot(
      projection.value.tabs,
      projection.value.groups,
      projection.value.activeTabId,
      {
        excludeTabIds: excludedTabIds,
        layout: projection.value.layout,
      },
    ))
  }

  private cancelScheduledSave(): void {
    if (this.timer === null) return
    this.dependencies.clearTimer(this.timer)
    this.timer = null
  }

  private stop(): void {
    this.cancelScheduledSave()
    this.unsubscribeSource?.()
    this.unsubscribeSource = null
    this.unsubscribeOwnership?.()
    this.unsubscribeOwnership = null
    this.unsubscribeFlush?.()
    this.unsubscribeFlush = null
    this.owner = null
    this.source = null
    this.binding = null
    this.lastScheduleSignature = null
  }
}

export const rendererTabSessionPersistenceService =
  new RendererTabSessionPersistenceService()
