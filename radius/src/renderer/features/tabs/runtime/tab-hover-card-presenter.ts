import { ensureFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import { rendererOmniboxSessionLifecycleService } from '@renderer/features/navigation/services/renderer-omnibox-session-lifecycle'
import type {
  TabHoverCardButtonEvent,
  TabHoverCardHideRequest,
  TabHoverCardHoverEvent,
  TabHoverCardPreviewItem,
  TabHoverCardShowRequest,
  TabHoverCardUpdateRequest,
} from '@shared/tab-hover-card/contracts'
import { normalizeTabHoverPreviewDataUri, normalizeTabHoverPreviewPanes } from '@shared/tab-hover-card/contracts'
import type {
  TabHoverCardActionAnchorRect,
  TabHoverCardActionEvent,
  TabHoverCardAnchorOffsetY,
  TabHoverCardController,
  TabHoverCardPayload,
  TabHoverCardShowAnchorRect,
} from './tab-hover-card-controller'

const HOVER_DELAY_MS = 500
const WARM_DELAY_MS = 0
const WARM_PERSIST_MS = 350
const LEAVE_GRACE_MS = 140

type TimerHandle = ReturnType<typeof setTimeout>

export interface TabHoverCardPresentationHost {
  clearTimer: (timer: TimerHandle) => void
  ensureFavicon: (favicon: string | null | undefined) => Promise<string | null | undefined>
  hide: (request: TabHoverCardHideRequest) => Promise<boolean>
  isSuppressed: () => boolean
  now: () => number
  screenOrigin: () => { x: number; y: number }
  setTimer: (callback: () => void, delayMs: number) => TimerHandle
  show: (request: TabHoverCardShowRequest) => Promise<boolean>
  update: (request: TabHoverCardUpdateRequest) => Promise<boolean>
  subscribeButton: (listener: (event: TabHoverCardButtonEvent) => void) => () => void
  subscribeHover: (listener: (event: TabHoverCardHoverEvent) => void) => () => void
  subscribeSuppression: (listener: () => void) => () => void
  subscribeWindowBlur: (listener: () => void) => () => void
  subscribeWindowPageHide: (listener: () => void) => () => void
}

function generatePromptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-hover-card:${crypto.randomUUID()}`
  }
  return `tab-hover-card:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

function getAnchorOffsetX(offsetX: number | undefined): number {
  return typeof offsetX === 'number' ? offsetX : 0
}

function getAnchorOffsetY(
  rect: TabHoverCardShowAnchorRect,
  offsetY: TabHoverCardAnchorOffsetY | undefined,
): number {
  if (offsetY === 'anchor-height') return rect.height
  return typeof offsetY === 'number' ? offsetY : 0
}

function getHostFromUrl(url: string): string {
  try {
    return new URL(url || '').host || ''
  } catch {
    return ''
  }
}

function normalizeDiffStats(
  diffStats: TabHoverCardPreviewItem['diffStats'],
): TabHoverCardPreviewItem['diffStats'] {
  if (!diffStats) return undefined
  return {
    additions: Math.max(0, Number(diffStats.additions) || 0),
    deletions: Math.max(0, Number(diffStats.deletions) || 0),
  }
}

export function normalizeTabHoverCardPreviewItemsForNative(
  items: readonly TabHoverCardPreviewItem[] | null | undefined,
  fallback: Pick<TabHoverCardPreviewItem, 'title' | 'url' | 'host'>,
): TabHoverCardPreviewItem[] {
  const sourceItems = items?.length ? items : [fallback]
  return sourceItems.map((item) => {
    const diffStats = normalizeDiffStats(item.diffStats)
    return {
      title: diffStats ? item.title || '' : item.title || 'New Tab',
      url: item.url || '',
      host: item.host ?? getHostFromUrl(item.url || ''),
      ...(item.symbolName ? { symbolName: item.symbolName } : {}),
      ...(item.hostIconName ? { hostIconName: item.hostIconName } : {}),
      ...(diffStats ? { diffStats } : {}),
    }
  })
}

async function resolveBookmarkFilled(payload: TabHoverCardPayload): Promise<boolean> {
  if (payload.showBookmarkAction === false) return false
  if (typeof payload.bookmarkFilled === 'boolean') return payload.bookmarkFilled
  if (!payload.resolveBookmarkFilled) return false
  try {
    return Boolean(await payload.resolveBookmarkFilled())
  } catch {
    return false
  }
}

export function createWindowTabHoverCardPresentationHost(): TabHoverCardPresentationHost {
  return {
    clearTimer: (timer) => clearTimeout(timer),
    ensureFavicon: ensureFaviconDataUri,
    hide: (request) => window.browserShell.hideTabHoverCard(request),
    isSuppressed: () => rendererOmniboxSessionLifecycleService.isPageFocusBlocked(),
    now: () => performance.now(),
    screenOrigin: () => ({ x: window.screenX, y: window.screenY }),
    setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
    show: (request) => window.browserShell.showTabHoverCard(request),
    update: (request) => window.browserShell.updateTabHoverCard(request),
    subscribeButton: (listener) => window.browserShell.onTabHoverCardButton(listener),
    subscribeHover: (listener) => window.browserShell.onTabHoverCardHover(listener),
    subscribeSuppression: (listener) => rendererOmniboxSessionLifecycleService.subscribeOpened(listener),
    subscribeWindowBlur: (listener) => {
      window.addEventListener('blur', listener)
      return () => window.removeEventListener('blur', listener)
    },
    subscribeWindowPageHide: (listener) => {
      window.addEventListener('pagehide', listener)
      return () => window.removeEventListener('pagehide', listener)
    },
  }
}

/** Framework-independent owner of the native hover-card panel lifetime. */
export class TabHoverCardPresenter implements TabHoverCardController {
  private generation = 0
  private promptId: string | null = null
  private showTimer: TimerHandle | null = null
  private hideTimer: TimerHandle | null = null
  private pendingTabId: number | null = null
  private visible = false
  private cardHovered = false
  private anchorHovered = false
  private lastVisibleAt = -Infinity
  private activeAction: {
    anchorRect: TabHoverCardActionAnchorRect
    onActionButton?: (event: TabHoverCardActionEvent) => void
    splitMenuPlacement: 'below' | 'left'
    tabId: number
  } | null = null
  private unsubscribers: Array<() => void> = []

  constructor(private readonly host: TabHoverCardPresentationHost) {}

  start(): void {
    if (this.unsubscribers.length > 0) return
    this.unsubscribers = [
      this.host.subscribeHover(this.handleHover),
      this.host.subscribeButton(this.handleButton),
      this.host.subscribeSuppression(this.hide),
      this.host.subscribeWindowBlur(this.hide),
      this.host.subscribeWindowPageHide(this.hide),
    ]
  }

  dispose(): void {
    this.hide()
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe()
  }

  readonly requestShow = (anchorElement: HTMLElement, payload: TabHoverCardPayload): void => {
    const rect = anchorElement.getBoundingClientRect()
    this.requestShowAtRect({
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    }, payload)
  }

  readonly requestShowAtRect = (
    rect: TabHoverCardShowAnchorRect,
    payload: TabHoverCardPayload,
  ): void => {
    this.start()
    if (this.host.isSuppressed()) {
      this.hide()
      return
    }
    this.clearShowTimer()
    this.clearHideTimer()
    this.anchorHovered = true
    this.pendingTabId = payload.tabId
    const generationAtSchedule = ++this.generation
    const delay = this.visible || this.host.now() - this.lastVisibleAt <= WARM_PERSIST_MS
      ? WARM_DELAY_MS
      : HOVER_DELAY_MS

    this.showTimer = this.host.setTimer(() => {
      this.showTimer = null
      void this.show(rect, payload, generationAtSchedule)
    }, delay)
  }

  readonly scheduleHide = (): void => {
    this.anchorHovered = false
    this.scheduleHideAfterGrace()
  }

  private scheduleHideAfterGrace(): void {
    if (this.cardHovered) return
    this.clearHideTimer()
    this.hideTimer = this.host.setTimer(() => {
      this.hideTimer = null
      if (!this.cardHovered && !this.anchorHovered) this.hide()
    }, LEAVE_GRACE_MS)
  }

  readonly hide: TabHoverCardController['hide'] = (options): void => {
    this.generation += 1
    this.clearShowTimer()
    this.clearHideTimer()
    this.pendingTabId = null
    this.cardHovered = false
    this.anchorHovered = false
    this.activeAction = null
    // Activation starts a new hover session, even during the warm leave window.
    if (options?.resetDelay) this.lastVisibleAt = -Infinity
    if (!this.visible || !this.promptId) return
    this.visible = false
    if (!options?.resetDelay) this.lastVisibleAt = this.host.now()
    void this.host.hide({ promptId: this.promptId })
  }

  private async show(
    rect: TabHoverCardShowAnchorRect,
    payload: TabHoverCardPayload,
    generationAtSchedule: number,
  ): Promise<void> {
    if (
      this.host.isSuppressed() ||
      this.generation !== generationAtSchedule ||
      this.pendingTabId !== payload.tabId ||
      rect.width === 0 ||
      rect.height === 0
    ) return
    const anchorOffsetX = getAnchorOffsetX(payload.anchorOffsetX)
    const anchorOffsetY = getAnchorOffsetY(rect, payload.anchorOffsetY)
    const coordinateSpace = payload.placement === 'right' ? 'screen' : 'view'
    const actionAnchorRect = {
      x: Math.round(rect.x + anchorOffsetX),
      y: Math.round(rect.y + anchorOffsetY),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    }
    const origin = this.host.screenOrigin()
    const anchorRect = coordinateSpace === 'screen'
      ? {
          ...actionAnchorRect,
          x: Math.round(origin.x + rect.x + anchorOffsetX),
          y: Math.round(origin.y + rect.y + anchorOffsetY),
        }
      : payload.anchorOrigin === 'bottom-right'
        ? {
            x: rect.x + rect.width + anchorOffsetX,
            y: rect.y + rect.height + anchorOffsetY,
            width: 1,
            height: 1,
          }
        : actionAnchorRect

    // Snapshot work never delays the text/actions card. A late result can only
    // update the exact hover generation that requested it.
    const previewTask = payload.resolvePreviewImage
      ? Promise.resolve().then(payload.resolvePreviewImage).catch(() => null)
      : null
    const panesTask = payload.resolvePreviewPanes
      ? Promise.resolve().then(payload.resolvePreviewPanes).catch(() => null) : null
    const [faviconDataUri, bookmarkFilled] = await Promise.all([
      this.host.ensureFavicon(payload.favicon),
      resolveBookmarkFilled(payload),
    ])
    if (
      this.host.isSuppressed() ||
      this.generation !== generationAtSchedule ||
      this.pendingTabId !== payload.tabId
    ) return

    const host = payload.displayHost?.trim() || getHostFromUrl(payload.url || '')
    const items = normalizeTabHoverCardPreviewItemsForNative(payload.items, {
      title: payload.title || 'New Tab',
      url: payload.url || '',
      host,
    })
    const promptId = this.promptId ?? generatePromptId()
    this.promptId = promptId
    this.visible = true
    this.activeAction = {
      anchorRect: actionAnchorRect,
      onActionButton: payload.onActionButton,
      splitMenuPlacement: payload.placement === 'right' ? 'left' : 'below',
      tabId: payload.tabId,
    }
    const initialPreview = normalizeTabHoverPreviewDataUri(payload.previewDataUri)
    const request: TabHoverCardShowRequest = {
      promptId,
      anchorRect,
      coordinateSpace,
      title: payload.title || 'New Tab',
      url: payload.url || '',
      host,
      faviconDataUri: faviconDataUri ?? null,
      previewDataUri: initialPreview,
      ...(payload.previewPanes !== undefined ? { previewPanes: normalizeTabHoverPreviewPanes(payload.previewPanes) } : {}),
      items,
      pinned: payload.pinned === true,
      showBookmarkAction: payload.showBookmarkAction ?? true,
      bookmarkFilled,
      placement: payload.placement,
      presentationTarget: payload.presentationTarget,
    }
    try {
      const shown = await this.host.show(request)
      if (this.generation !== generationAtSchedule) return
      if (!shown) {
        this.visible = false
        this.activeAction = null
        return
      }
      if (previewTask) void previewTask.then(async preview => {
        const previewDataUri = normalizeTabHoverPreviewDataUri(preview)
        if (!previewDataUri || previewDataUri === initialPreview ||
          this.host.isSuppressed() ||
          this.generation !== generationAtSchedule || !this.visible ||
          this.pendingTabId !== payload.tabId || this.promptId !== promptId) return
        await this.host.update({ ...request, previewDataUri })
      }).catch(error => console.warn('[browser-shell] tab preview update failed', error))
      if (panesTask) void panesTask.then(async panes => {
        const previewPanes = normalizeTabHoverPreviewPanes(panes)
        if (!previewPanes || this.host.isSuppressed() ||
          this.generation !== generationAtSchedule || !this.visible ||
          this.pendingTabId !== payload.tabId || this.promptId !== promptId) return
        await this.host.update({ ...request, previewPanes })
      }).catch(error => console.warn('[browser-shell] split preview update failed', error))
    } catch (error) {
      console.error('[browser-shell] tab hover card show failed', error)
      if (this.generation === generationAtSchedule) {
        this.visible = false
        this.activeAction = null
      }
    }
  }

  private readonly handleHover = (event: TabHoverCardHoverEvent): void => {
    if (event.promptId !== this.promptId) return
    if (event.hovered) {
      this.cardHovered = true
      this.clearHideTimer()
      return
    }
    this.cardHovered = false
    // Moving the persistent panel can emit an exit while its next tab is still
    // hovered. Crossing back from the card to a row also gets the same grace.
    if (!this.anchorHovered) this.scheduleHideAfterGrace()
  }

  private readonly handleButton = (event: TabHoverCardButtonEvent): void => {
    if (event.promptId !== this.promptId || !this.activeAction) return
    const action = event.action ?? 'click'
    const buttonAnchorRect = event.buttonAnchorRect
    this.activeAction.onActionButton?.({
      action,
      anchorRect: buttonAnchorRect ?? this.activeAction.anchorRect,
      anchorCoordinateSpace: buttonAnchorRect ? 'screen' : 'view',
      buttonId: String(event.buttonId ?? ''),
      splitMenuPlacement: this.activeAction.splitMenuPlacement,
      tabId: this.activeAction.tabId,
    })
    if (action === 'click') this.hide()
  }

  private clearShowTimer(): void {
    if (this.showTimer === null) return
    this.host.clearTimer(this.showTimer)
    this.showTimer = null
  }

  private clearHideTimer(): void {
    if (this.hideTimer === null) return
    this.host.clearTimer(this.hideTimer)
    this.hideTimer = null
  }
}
