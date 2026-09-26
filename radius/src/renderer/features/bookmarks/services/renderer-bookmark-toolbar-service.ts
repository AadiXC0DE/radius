import type {
  BookmarkPopoverFolderEntry,
  BookmarkPopoverShowRequest,
  BookmarkPopoverShowResponse,
} from '@shared/bookmarks/contracts'
import {
  collectBookmarkFolderEntries,
  ROOT_BOOKMARKS_BAR_ID,
  type BookmarkNode,
} from '@renderer/features/bookmarks/lib/bookmark-tree'
import { isBookmarkableUrl } from '@renderer/features/bookmarks/lib/url'

export interface RendererBookmarkNamespace {
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
  startListening?: () => void
  stopListening?: () => void
  getPageState?: (url: string) => Promise<{
    url: string
    canBookmark: boolean
    isBookmarked: boolean
    bookmark?: BookmarkNode
  }>
  bookmarkPage?: (details: {
    parentId?: string
    title?: string
    url: string
  }) => Promise<BookmarkNode>
  search: (query: string) => Promise<BookmarkNode[]>
  getTree: () => Promise<BookmarkNode[]>
  create: (details: { parentId?: string; title: string; url?: string }) => Promise<BookmarkNode>
  update: (id: string, changes: { title?: string; url?: string }) => Promise<BookmarkNode>
  move: (
    id: string,
    destinationOrParentId: { parentId: string; index?: number } | string,
    index?: number,
  ) => Promise<BookmarkNode>
  remove: (id: string) => Promise<void>
}

export interface RendererBookmarkHost {
  addEventListener?: (type: string, listener: (event: Event) => void) => void
  removeEventListener?: (type: string, listener: (event: Event) => void) => void
  bookmarks?: RendererBookmarkNamespace
}

export interface RendererBookmarkToolbarTarget {
  tabId: number
  title: string
  url: string
  webContents: RendererBookmarkHost | null
}

export interface RendererBookmarkToolbarSnapshot {
  bookmarkable: boolean
  isBookmarked: boolean
  revision: number
  tabId: number | null
}

const EMPTY_BOOKMARK_TOOLBAR_SNAPSHOT: RendererBookmarkToolbarSnapshot = Object.freeze({
  bookmarkable: false,
  isBookmarked: false,
  revision: 0,
  tabId: null,
})

export interface RendererBookmarkPopoverHost {
  show: (request: BookmarkPopoverShowRequest) => Promise<BookmarkPopoverShowResponse>
}

function createWindowRendererBookmarkPopoverHost(): RendererBookmarkPopoverHost {
  return {
    show: (request) => window.browserShell.showBookmarkPopover(request),
  }
}

function bookmarksNamespace(target: RendererBookmarkToolbarTarget | null): RendererBookmarkNamespace | null {
  return target?.webContents?.bookmarks ?? null
}

async function resolvePageBookmark(
  namespace: RendererBookmarkNamespace,
  url: string,
): Promise<BookmarkNode | null> {
  if (namespace.getPageState) {
    try {
      const state = await namespace.getPageState(url)
      if (state.isBookmarked && state.bookmark?.id) return state.bookmark
      return null
    } catch {
      // Older or temporarily unavailable fork builds fall back to exact search.
    }
  }
  const matches = await namespace.search(url)
  return matches.find((node) => node.url === url) ?? null
}

async function collectFolders(
  namespace: RendererBookmarkNamespace,
): Promise<BookmarkPopoverFolderEntry[]> {
  try {
    return collectBookmarkFolderEntries(await namespace.getTree())
  } catch (error) {
    console.warn('[browser-shell] cv.bookmarks.getTree failed', error)
    return []
  }
}

async function moveBookmark(
  namespace: RendererBookmarkNamespace,
  bookmarkId: string,
  parentId: string,
): Promise<BookmarkNode> {
  if (namespace.move.length >= 3) return namespace.move(bookmarkId, parentId)
  return namespace.move(bookmarkId, { parentId })
}

async function applyBookmarkIntent(
  namespace: RendererBookmarkNamespace,
  bookmarkId: string,
  initialName: string,
  initialFolderId: string,
  result: BookmarkPopoverShowResponse,
): Promise<void> {
  if (result.action === 'cancel') return
  if (result.action === 'remove') {
    await namespace.remove(bookmarkId)
    return
  }

  const finalName = (result.name ?? '').trim()
  if (finalName && finalName !== initialName) {
    await namespace.update(bookmarkId, { title: finalName })
  }

  let targetFolderId = result.folderId
  const newFolderName = (result.newFolderName ?? '').trim()
  if (newFolderName) {
    const folder = await namespace.create({
      parentId: ROOT_BOOKMARKS_BAR_ID,
      title: newFolderName,
    })
    targetFolderId = folder.id
  }
  if (targetFolderId && targetFolderId !== initialFolderId) {
    await moveBookmark(namespace, bookmarkId, targetFolderId)
  }
}

function snapshotsEqual(
  left: RendererBookmarkToolbarSnapshot,
  right: RendererBookmarkToolbarSnapshot,
): boolean {
  return left.tabId === right.tabId &&
    left.bookmarkable === right.bookmarkable &&
    left.isBookmarked === right.isBookmarked
}

/**
 * Window-lifetime bookmark state and command service for native browser chrome.
 * It observes the Electron bookmark namespace directly and never owns bookmark
 * records; every refresh comes from the fork's authoritative model.
 */
export class RendererBookmarkToolbarService {
  private target: RendererBookmarkToolbarTarget | null = null
  private targetGeneration = 0
  private pending = false
  private detachTargetListeners: (() => void) | null = null
  private readonly listeners = new Set<() => void>()
  private snapshot: RendererBookmarkToolbarSnapshot = EMPTY_BOOKMARK_TOOLBAR_SNAPSHOT

  constructor(
    private readonly popover: RendererBookmarkPopoverHost =
      createWindowRendererBookmarkPopoverHost(),
  ) {}

  readonly getSnapshot = (): RendererBookmarkToolbarSnapshot => this.snapshot

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererBookmarkToolbarTarget | null): void {
    const normalizedTarget = target
      ? { ...target, title: target.title.trim(), url: target.url.trim() }
      : null
    const sourceChanged = this.target?.tabId !== normalizedTarget?.tabId ||
      this.target?.webContents !== normalizedTarget?.webContents ||
      this.target?.url !== normalizedTarget?.url
    this.target = normalizedTarget
    if (!sourceChanged) return

    this.targetGeneration += 1
    this.detachTargetListeners?.()
    this.detachTargetListeners = null
    const namespace = bookmarksNamespace(normalizedTarget)
    const bookmarkable = isBookmarkableUrl(normalizedTarget?.url)
    this.publish({
      tabId: normalizedTarget?.tabId ?? null,
      bookmarkable,
      isBookmarked: false,
    })
    if (!namespace || !bookmarkable || !normalizedTarget) return
    this.attachTargetListeners(normalizedTarget, namespace)
    void this.refresh(this.targetGeneration)
  }

  release(): void {
    this.targetGeneration += 1
    this.target = null
    this.pending = false
    this.detachTargetListeners?.()
    this.detachTargetListeners = null
    this.publish({ tabId: null, bookmarkable: false, isBookmarked: false })
  }

  async openPopover(
    tabId: number,
    anchorRect: BookmarkPopoverShowRequest['anchorRect'],
    sourceCellId: string | null = null,
  ): Promise<boolean> {
    if (this.pending) return false
    const target = this.target
    const namespace = bookmarksNamespace(target)
    const url = target?.url.trim() ?? ''
    if (!target || target.tabId !== tabId || !namespace || !isBookmarkableUrl(url)) return false

    this.pending = true
    const generation = this.targetGeneration
    try {
      let bookmark = await resolvePageBookmark(namespace, url)
      const isNewlyAdded = !bookmark
      if (!bookmark) {
        const title = target.title || url
        bookmark = namespace.bookmarkPage
          ? await namespace.bookmarkPage({ parentId: ROOT_BOOKMARKS_BAR_ID, title, url })
          : await namespace.create({ parentId: ROOT_BOOKMARKS_BAR_ID, title, url })
        if (generation === this.targetGeneration) {
          this.publish({ tabId, bookmarkable: true, isBookmarked: true })
        }
      }

      const initialName = bookmark.title?.trim() || target.title || url
      const initialFolderId = bookmark.parentId ?? ROOT_BOOKMARKS_BAR_ID
      const result = await this.popover.show({
        promptId: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `bookmark-${Date.now()}-${Math.random()}`,
        anchorRect,
        sourceTabId: tabId,
        sourceCellId,
        title: isNewlyAdded ? 'Bookmark added' : 'Edit bookmark',
        name: initialName,
        folders: await collectFolders(namespace),
        currentFolderId: initialFolderId,
      })
      await applyBookmarkIntent(namespace, bookmark.id, initialName, initialFolderId, result)
      return true
    } catch (error) {
      console.error('[browser-shell] native bookmark action failed', error)
      return false
    } finally {
      this.pending = false
      if (generation === this.targetGeneration) void this.refresh(generation)
    }
  }

  private attachTargetListeners(
    target: RendererBookmarkToolbarTarget,
    namespace: RendererBookmarkNamespace,
  ): void {
    const refresh = () => { void this.refresh(this.targetGeneration) }
    const eventNames = ['created', 'removed', 'changed', 'moved']
    if (namespace.addEventListener && namespace.removeEventListener) {
      for (const eventName of eventNames) namespace.addEventListener(eventName, refresh)
      this.detachTargetListeners = () => {
        for (const eventName of eventNames) namespace.removeEventListener?.(eventName, refresh)
      }
      return
    }
    if (target.webContents?.addEventListener && target.webContents.removeEventListener) {
      namespace.startListening?.()
      const legacyEventNames = eventNames.map((name) => `bookmark-${name}`)
      for (const eventName of legacyEventNames) target.webContents.addEventListener(eventName, refresh)
      this.detachTargetListeners = () => {
        for (const eventName of legacyEventNames) {
          target.webContents?.removeEventListener?.(eventName, refresh)
        }
        namespace.stopListening?.()
      }
    }
  }

  private async refresh(generation: number): Promise<void> {
    const target = this.target
    const namespace = bookmarksNamespace(target)
    if (!target || !namespace || !isBookmarkableUrl(target.url)) return
    try {
      const bookmark = await resolvePageBookmark(namespace, target.url)
      if (generation !== this.targetGeneration) return
      this.publish({ tabId: target.tabId, bookmarkable: true, isBookmarked: Boolean(bookmark) })
    } catch (error) {
      if (generation !== this.targetGeneration) return
      console.warn('[browser-shell] cv.bookmarks page-state refresh failed', error)
      this.publish({ tabId: target.tabId, bookmarkable: true, isBookmarked: false })
    }
  }

  private publish(next: Omit<RendererBookmarkToolbarSnapshot, 'revision'>): void {
    const candidate = { ...next, revision: this.snapshot.revision }
    if (snapshotsEqual(this.snapshot, candidate)) return
    this.snapshot = { ...candidate, revision: this.snapshot.revision + 1 }
    for (const listener of this.listeners) listener()
  }
}

interface RendererBookmarkToolbarRegistryEntry {
  service: RendererBookmarkToolbarService
  unsubscribe: () => void
}

/**
 * Window-scoped collection of per-WebContents bookmark projections.
 *
 * Every visible native split pane keeps its own generation-fenced observer.
 * The focused snapshot preserves the old single-target API, while exact-tab
 * snapshots let AppKit render inactive pane state without a React publication.
 */
export class RendererBookmarkToolbarRegistry {
  private activeTabId: number | null = null
  private batching = false
  private openingTabId: number | null = null
  private pendingPublication = false
  private readonly entries = new Map<number, RendererBookmarkToolbarRegistryEntry>()
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly createService: () => RendererBookmarkToolbarService = () => (
      new RendererBookmarkToolbarService()
    ),
  ) {}

  readonly getSnapshot = (): RendererBookmarkToolbarSnapshot => (
    this.activeTabId === null
      ? EMPTY_BOOKMARK_TOOLBAR_SNAPSHOT
      : this.entries.get(this.activeTabId)?.service.getSnapshot()
        ?? EMPTY_BOOKMARK_TOOLBAR_SNAPSHOT
  )

  readonly getSnapshotForTab = (tabId: number): RendererBookmarkToolbarSnapshot => (
    this.entries.get(tabId)?.service.getSnapshot() ?? EMPTY_BOOKMARK_TOOLBAR_SNAPSHOT
  )

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  updateTarget(target: RendererBookmarkToolbarTarget | null): boolean {
    return this.updateTargets(target ? [target] : [], target?.tabId ?? null)
  }

  updateTargets(
    targets: readonly RendererBookmarkToolbarTarget[],
    activeTabId: number | null,
  ): boolean {
    const targetsByTabId = new Map<number, RendererBookmarkToolbarTarget>()
    for (const target of targets) targetsByTabId.set(target.tabId, target)

    let changed = false
    this.batching = true
    try {
      for (const [tabId, entry] of this.entries) {
        if (targetsByTabId.has(tabId)) continue
        entry.unsubscribe()
        entry.service.release()
        this.entries.delete(tabId)
        changed = true
      }
      for (const target of targetsByTabId.values()) {
        let entry = this.entries.get(target.tabId)
        if (!entry) {
          const service = this.createService()
          entry = {
            service,
            unsubscribe: service.subscribe(this.publish),
          }
          this.entries.set(target.tabId, entry)
          changed = true
        }
        const before = entry.service.getSnapshot().revision
        entry.service.updateTarget(target)
        changed = entry.service.getSnapshot().revision !== before || changed
      }
      const nextActiveTabId = activeTabId !== null && targetsByTabId.has(activeTabId)
        ? activeTabId
        : null
      if (this.activeTabId !== nextActiveTabId) {
        this.activeTabId = nextActiveTabId
        changed = true
      }
    } finally {
      this.batching = false
    }
    if (changed || this.pendingPublication) {
      this.pendingPublication = false
      this.publish()
    }
    return changed
  }

  release(): boolean {
    return this.updateTargets([], null)
  }

  async openPopover(
    tabId: number,
    anchorRect: BookmarkPopoverShowRequest['anchorRect'],
    sourceCellId: string | null = null,
  ): Promise<boolean> {
    if (this.openingTabId !== null) return false
    const service = this.entries.get(tabId)?.service
    if (!service) return false
    this.openingTabId = tabId
    try {
      return await service.openPopover(tabId, anchorRect, sourceCellId)
    } finally {
      if (this.openingTabId === tabId) this.openingTabId = null
    }
  }

  private readonly publish = (): void => {
    if (this.batching) {
      this.pendingPublication = true
      return
    }
    for (const listener of this.listeners) listener()
  }
}

export const rendererBookmarkToolbarService = new RendererBookmarkToolbarRegistry()
