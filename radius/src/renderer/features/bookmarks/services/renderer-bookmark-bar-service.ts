import type { BookmarkBarVisibilityPreference } from '@shared/settings/contracts'
import type {
  NativeBrowserShellBookmarkBarCommand,
  NativeBrowserShellBookmarkBarItem,
} from '@shared/native-shell/contracts'
import {
  buildBookmarksBarItems,
  ROOT_BOOKMARKS_BAR_ID,
  ROOT_OTHER_BOOKMARKS_ID,
  type BookmarkBarItem,
  type BookmarkNode,
} from '@renderer/features/bookmarks/lib/bookmark-tree'
import {
  ensureFaviconDataUri,
  ensureSavedPageFaviconDataUri,
  getRenderableFaviconSrc,
  type FaviconWebContentsSource,
} from '@renderer/shared/lib/favicon-cache'
import {
  settingsPreferencesStore,
  type SettingsPreferencesSnapshot,
} from '@renderer/features/settings/state/settings-preferences-store'
import type {
  BookmarkAddressDialogShowResponse,
  BookmarkNewFolderDialogShowResponse,
} from '@shared/bookmarks/contracts'
import type {
  RendererBookmarkHost,
  RendererBookmarkNamespace,
} from './renderer-bookmark-toolbar-service'

export interface RendererBookmarkBarTarget {
  tabId: number
  webContents: (RendererBookmarkHost & Partial<FaviconWebContentsSource>) | null
}

export interface RendererBookmarkBarSnapshot {
  items: NativeBrowserShellBookmarkBarItem[]
  revision: number
  visibility: BookmarkBarVisibilityPreference
}

interface RendererBookmarkBarSettingsSource {
  getSnapshot: () => Pick<SettingsPreferencesSnapshot, 'preferences'>
  subscribe: (listener: () => void) => () => void
}

export interface RendererBookmarkBarHost {
  showAddressDialog: (url: string) => Promise<BookmarkAddressDialogShowResponse>
  showNewFolderDialog: () => Promise<BookmarkNewFolderDialogShowResponse>
  updateVisibility: (visibility: BookmarkBarVisibilityPreference) => Promise<unknown>
}

interface RendererBookmarkBarFaviconResolver {
  ensureForPage: (
    pageUrl: string,
    source: FaviconWebContentsSource | null,
    aliases: ReadonlyArray<string | undefined | null>,
  ) => Promise<string | null>
  ensureForUrl: (faviconUrl: string | undefined) => Promise<string | null>
  readCached: (value: string | undefined) => string | undefined
}

const EMPTY_SNAPSHOT: RendererBookmarkBarSnapshot = Object.freeze({
  items: [],
  revision: 0,
  visibility: 'newtab',
})

function createWindowBookmarkBarHost(): RendererBookmarkBarHost {
  return {
    showAddressDialog: (url) => window.browserShell.showBookmarkAddressDialog({ url }),
    showNewFolderDialog: () => window.browserShell.showBookmarkNewFolderDialog(),
    updateVisibility: (bookmarkBarVisibility) => (
      window.browserShell.updateSettingsPreferences({ bookmarkBarVisibility })
    ),
  }
}

const defaultFaviconResolver: RendererBookmarkBarFaviconResolver = {
  ensureForPage: (pageUrl, source, aliases) => (
    ensureSavedPageFaviconDataUri(pageUrl, source, 16, aliases)
  ),
  ensureForUrl: (faviconUrl) => ensureFaviconDataUri(faviconUrl, 16),
  readCached: (value) => getRenderableFaviconSrc(value),
}

function normalizeVisibility(value: unknown): BookmarkBarVisibilityPreference {
  return value === 'always' || value === 'newtab' || value === 'never'
    ? value
    : 'newtab'
}

function namespaceForTarget(target: RendererBookmarkBarTarget | null): RendererBookmarkNamespace | null {
  return target?.webContents?.bookmarks ?? null
}

function faviconSourceForTarget(target: RendererBookmarkBarTarget | null): FaviconWebContentsSource | null {
  const source = target?.webContents
  return source && Number.isInteger(source.id) && Number(source.id) > 0
    ? source as FaviconWebContentsSource
    : null
}

function moveBookmark(
  namespace: RendererBookmarkNamespace,
  id: string,
  parentId: string,
): Promise<BookmarkNode> {
  if (namespace.move.length >= 3) return namespace.move(id, parentId)
  return namespace.move(id, { parentId })
}

function cachedNativeItem(
  item: BookmarkBarItem,
  favicons: RendererBookmarkBarFaviconResolver,
): NativeBrowserShellBookmarkBarItem {
  if (item.type === 'folder') {
    return {
      type: 'folder',
      id: item.id,
      title: item.title.trim() || 'Untitled folder',
      url: null,
      faviconUrl: null,
      children: item.children.map((child) => cachedNativeItem(child, favicons)),
    }
  }
  return {
    type: 'bookmark',
    id: item.id,
    title: item.title.trim() || item.url,
    url: item.url,
    faviconUrl:
      favicons.readCached(item.url) ??
      favicons.readCached(item.faviconUrl) ??
      null,
    children: [],
  }
}

async function resolvedNativeItem(
  item: BookmarkBarItem,
  source: FaviconWebContentsSource | null,
  favicons: RendererBookmarkBarFaviconResolver,
): Promise<NativeBrowserShellBookmarkBarItem> {
  if (item.type === 'folder') {
    return {
      type: 'folder',
      id: item.id,
      title: item.title.trim() || 'Untitled folder',
      url: null,
      faviconUrl: null,
      children: await Promise.all(
        item.children.map((child) => resolvedNativeItem(child, source, favicons)),
      ),
    }
  }
  const faviconUrl =
    await favicons.ensureForPage(item.url, source, [item.faviconUrl]) ??
    await favicons.ensureForUrl(item.faviconUrl) ??
    favicons.readCached(item.url) ??
    favicons.readCached(item.faviconUrl) ??
    null
  return {
    type: 'bookmark',
    id: item.id,
    title: item.title.trim() || item.url,
    url: item.url,
    faviconUrl,
    children: [],
  }
}

function findItem(
  items: readonly NativeBrowserShellBookmarkBarItem[],
  id: string,
): NativeBrowserShellBookmarkBarItem | null {
  for (const item of items) {
    if (item.id === id) return item
    const descendant = findItem(item.children, id)
    if (descendant) return descendant
  }
  return null
}

function snapshotsEqual(
  left: RendererBookmarkBarSnapshot,
  right: Omit<RendererBookmarkBarSnapshot, 'revision'>,
): boolean {
  return left.visibility === right.visibility &&
    JSON.stringify(left.items) === JSON.stringify(right.items)
}

/**
 * Window-lifetime projection of Electron's authoritative bookmark tree into
 * the native shell protocol. It owns no committed bookmark state: mutations
 * are sent to the exact visible WebContents namespace and every presentation
 * refresh is rebuilt from `getTree()`.
 */
export class RendererBookmarkBarService {
  private readonly targets = new Map<number, RendererBookmarkBarTarget>()
  private activeTabId: number | null = null
  private sourceTarget: RendererBookmarkBarTarget | null = null
  private sourceGeneration = 0
  private refreshSequence = 0
  private detachSourceListeners: (() => void) | null = null
  private unsubscribeSettings: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private snapshot: RendererBookmarkBarSnapshot

  constructor(
    private readonly settings: RendererBookmarkBarSettingsSource = settingsPreferencesStore,
    private readonly host: RendererBookmarkBarHost = createWindowBookmarkBarHost(),
    private readonly favicons: RendererBookmarkBarFaviconResolver = defaultFaviconResolver,
  ) {
    this.snapshot = {
      ...EMPTY_SNAPSHOT,
      visibility: normalizeVisibility(settings.getSnapshot().preferences.bookmarkBarVisibility),
    }
  }

  readonly getSnapshot = (): RendererBookmarkBarSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    const shouldStart = this.listeners.size === 0
    this.listeners.add(listener)
    if (shouldStart) this.start()
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.stop()
    }
  }

  updateTargets(
    targets: readonly RendererBookmarkBarTarget[],
    activeTabId: number | null,
  ): boolean {
    const previousSource = this.sourceTarget
    this.targets.clear()
    for (const target of targets) this.targets.set(target.tabId, target)
    this.activeTabId = activeTabId !== null && this.targets.has(activeTabId)
      ? activeTabId
      : null
    this.sourceTarget = this.activeTabId === null
      ? this.targets.values().next().value ?? null
      : this.targets.get(this.activeTabId) ?? null
    const sourceChanged = previousSource?.tabId !== this.sourceTarget?.tabId ||
      previousSource?.webContents !== this.sourceTarget?.webContents
    if (sourceChanged) this.rebindSource()
    return sourceChanged
  }

  release(): void {
    this.targets.clear()
    this.activeTabId = null
    this.sourceTarget = null
    this.rebindSource()
  }

  bookmarkUrl(bookmarkId: string): string | null {
    const item = findItem(this.snapshot.items, bookmarkId)
    return item?.type === 'bookmark' ? item.url : null
  }

  async execute(
    tabId: number,
    bookmarkId: string | null,
    command: NativeBrowserShellBookmarkBarCommand,
    value?: string,
  ): Promise<boolean> {
    if (command === 'manage-bookmarks') return true
    if (command === 'set-visibility-always') {
      await this.host.updateVisibility('always')
      return true
    }
    if (command === 'set-visibility-newtab') {
      await this.host.updateVisibility('newtab')
      return true
    }
    if (command === 'set-visibility-never') {
      await this.host.updateVisibility('never')
      return true
    }

    const target = this.targets.get(tabId) ?? null
    const namespace = namespaceForTarget(target)
    if (!namespace) return false
    const item = bookmarkId ? findItem(this.snapshot.items, bookmarkId) : null

    try {
      if (command === 'new-folder') {
        const result = await this.host.showNewFolderDialog()
        if (result.action !== 'create') return true
        const title = result.title.trim()
        if (!title) return true
        const folder = await namespace.create({ parentId: ROOT_BOOKMARKS_BAR_ID, title })
        if (item) await moveBookmark(namespace, item.id, folder.id)
      } else if (command === 'rename') {
        const title = value?.trim() ?? ''
        if (!item || !title || title === item.title) return Boolean(item)
        await namespace.update(item.id, { title })
      } else if (command === 'edit-address') {
        if (!item || item.type !== 'bookmark' || !item.url) return false
        const result = await this.host.showAddressDialog(item.url)
        if (result.action === 'save') {
          const url = result.url.trim()
          if (url && url !== item.url) await namespace.update(item.id, { url })
        }
      } else if (command === 'move-to-other-bookmarks') {
        if (!item) return false
        await moveBookmark(namespace, item.id, ROOT_OTHER_BOOKMARKS_ID)
      } else if (command === 'delete') {
        if (!item) return false
        await namespace.remove(item.id)
      } else {
        return false
      }
      void this.refresh(this.sourceGeneration)
      return true
    } catch (error) {
      console.error('[browser-shell] native bookmark bar command failed', error)
      return false
    }
  }

  private start(): void {
    this.unsubscribeSettings = this.settings.subscribe(this.handleSettingsChange)
    this.rebindSource()
    this.handleSettingsChange()
  }

  private stop(): void {
    this.unsubscribeSettings?.()
    this.unsubscribeSettings = null
    this.detachSourceListeners?.()
    this.detachSourceListeners = null
    this.sourceGeneration += 1
    this.refreshSequence += 1
  }

  private readonly handleSettingsChange = (): void => {
    this.publish({
      items: this.snapshot.items,
      visibility: normalizeVisibility(
        this.settings.getSnapshot().preferences.bookmarkBarVisibility,
      ),
    })
  }

  private rebindSource(): void {
    this.sourceGeneration += 1
    this.refreshSequence += 1
    this.detachSourceListeners?.()
    this.detachSourceListeners = null
    if (this.listeners.size === 0) return
    const generation = this.sourceGeneration
    const target = this.sourceTarget
    const namespace = namespaceForTarget(target)
    if (!target || !namespace) {
      this.publish({ items: [], visibility: this.snapshot.visibility })
      return
    }

    const refresh = () => { void this.refresh(generation) }
    const eventNames = ['created', 'removed', 'changed', 'moved']
    if (namespace.addEventListener && namespace.removeEventListener) {
      for (const eventName of eventNames) namespace.addEventListener(eventName, refresh)
      this.detachSourceListeners = () => {
        for (const eventName of eventNames) namespace.removeEventListener?.(eventName, refresh)
      }
    } else if (target.webContents?.addEventListener && target.webContents.removeEventListener) {
      namespace.startListening?.()
      const legacyEventNames = eventNames.map((name) => `bookmark-${name}`)
      for (const eventName of legacyEventNames) {
        target.webContents.addEventListener(eventName, refresh)
      }
      this.detachSourceListeners = () => {
        for (const eventName of legacyEventNames) {
          target.webContents?.removeEventListener?.(eventName, refresh)
        }
        namespace.stopListening?.()
      }
    }
    void this.refresh(generation)
  }

  private async refresh(generation: number): Promise<void> {
    const requestSequence = ++this.refreshSequence
    const target = this.sourceTarget
    const namespace = namespaceForTarget(target)
    if (!target || !namespace) return
    try {
      const items = buildBookmarksBarItems(await namespace.getTree())
      if (generation !== this.sourceGeneration || requestSequence !== this.refreshSequence) return
      this.publish({
        items: items.map((item) => cachedNativeItem(item, this.favicons)),
        visibility: this.snapshot.visibility,
      })
      const source = faviconSourceForTarget(target)
      const resolved = await Promise.all(
        items.map((item) => resolvedNativeItem(item, source, this.favicons)),
      )
      if (generation !== this.sourceGeneration || requestSequence !== this.refreshSequence) return
      this.publish({ items: resolved, visibility: this.snapshot.visibility })
    } catch (error) {
      if (generation !== this.sourceGeneration || requestSequence !== this.refreshSequence) return
      console.warn('[browser-shell] cv.bookmarks.getTree failed', error)
      this.publish({ items: [], visibility: this.snapshot.visibility })
    }
  }

  private publish(next: Omit<RendererBookmarkBarSnapshot, 'revision'>): void {
    if (snapshotsEqual(this.snapshot, next)) return
    this.snapshot = { ...next, revision: this.snapshot.revision + 1 }
    for (const listener of this.listeners) listener()
  }
}

export const rendererBookmarkBarService = new RendererBookmarkBarService()
