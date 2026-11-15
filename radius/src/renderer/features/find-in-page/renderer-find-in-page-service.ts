import type {
  FindInPageNativeEvent,
  FindInPageRect,
  FindInPageShowRequest,
  FindInPageUpdateRequest,
} from '@shared/find-in-page/contracts'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  FIND_COMMAND_EVENT,
  type FindCommand,
  type FindCommandEventDetail,
  firstFiniteNumber,
  firstNonNegativeFiniteNumber,
  getFoundInPageFinalUpdate,
  getFoundInPageResult,
} from '@renderer/features/shell/lib/find-in-page-result'

export type FindableWebContentsHandle = WebContentsHandle & {
  find?: {
    start?: (
      text: string,
      options?: { forward?: boolean; matchCase?: boolean },
    ) => Promise<number> | number
    next?: (
      text: string,
      options?: { forward?: boolean; matchCase?: boolean },
    ) => Promise<number> | number
    stop?: (action: FindStopAction) => void
  }
}

type FindStopAction = 'clearSelection' | 'keepSelection' | 'activateSelection'

type FindInPageEventSource = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

interface FindResultState {
  requestId: number | null
  matchCount: number | null
  activeMatchOrdinal: number | null
  finalUpdate: boolean
}

export interface RendererFindInPageTarget {
  webContents: WebContentsHandle | null
  contentViewElement: FindInPageEventSource | null
  getViewportRect: () => FindInPageRect
  targetWebContentsId: number | null
  url: string | undefined
}

export interface RendererFindInPageHost {
  addWindowEventListener: (type: string, listener: EventListener) => void
  removeWindowEventListener: (type: string, listener: EventListener) => void
  show: (request: FindInPageShowRequest) => Promise<boolean> | boolean
  update: (request: FindInPageUpdateRequest) => Promise<boolean> | boolean
  hide: (sessionId: string) => Promise<boolean> | boolean
  onNativeEvent: (listener: (event: FindInPageNativeEvent) => void) => () => void
}

const FIND_SESSION_ID = 'browser-shell-find'
const UNKNOWN_FIND_RESULT_COUNT = -1
const PENDING_FIND_SESSION_ID = Number.MAX_SAFE_INTEGER
const EMPTY_VIEWPORT_RECT: FindInPageRect = { x: 0, y: 0, width: 0, height: 0 }
const EMPTY_FIND_RESULT_STATE: FindResultState = {
  requestId: null,
  matchCount: null,
  activeMatchOrdinal: null,
  finalUpdate: false,
}

const EMPTY_TARGET: RendererFindInPageTarget = {
  webContents: null,
  contentViewElement: null,
  getViewportRect: () => EMPTY_VIEWPORT_RECT,
  targetWebContentsId: null,
  url: undefined,
}

function toNativeFindResultCount(value: number | null): number {
  return value ?? UNKNOWN_FIND_RESULT_COUNT
}

function createWindowRendererFindInPageHost(): RendererFindInPageHost {
  return {
    addWindowEventListener: (type, listener) => window.addEventListener(type, listener),
    removeWindowEventListener: (type, listener) => window.removeEventListener(type, listener),
    show: (request) => window.browserShell.showFindInPage(request),
    update: (request) => window.browserShell.updateFindInPage(request),
    hide: (sessionId) => window.browserShell.hideFindInPage({ sessionId }),
    onNativeEvent: (listener) => window.browserShell.onFindInPageEvent(listener),
  }
}

/**
 * Window-lifetime find session used by both the AppKit shell and the legacy
 * renderer shell. The service owns command/result state while its target owns
 * only the authoritative WebContents identity and fallback geometry source.
 */
export class RendererFindInPageService {
  private active = false
  private visible = false
  private target: RendererFindInPageTarget = EMPTY_TARGET
  private result: FindResultState = EMPTY_FIND_RESULT_STATE
  private searchText = ''
  private currentFindSessionId: number | null = null
  private findRequestGeneration = 0
  private presentationGeneration = 0
  private unsubscribeNativeEvent: (() => void) | null = null
  private detachFoundInPageListeners: (() => void) | null = null

  constructor(
    private readonly host: RendererFindInPageHost = createWindowRendererFindInPageHost(),
  ) {}

  start(): void {
    if (this.active) return
    this.active = true
    this.unsubscribeNativeEvent = this.host.onNativeEvent(this.handleNativeEvent)
    this.host.addWindowEventListener(FIND_COMMAND_EVENT, this.handleFindCommand)
    this.host.addWindowEventListener('resize', this.handleLayoutChange)
    this.bindFoundInPageListeners()
  }

  stop(): void {
    if (!this.active) return
    this.active = false
    this.detachFoundInPageListeners?.()
    this.detachFoundInPageListeners = null
    this.unsubscribeNativeEvent?.()
    this.unsubscribeNativeEvent = null
    this.host.removeWindowEventListener(FIND_COMMAND_EVENT, this.handleFindCommand)
    this.host.removeWindowEventListener('resize', this.handleLayoutChange)
    if (this.visible) {
      this.stopFindInPage('clearSelection')
      this.closeNativeFindPanel()
    }
  }

  updateTarget(target: RendererFindInPageTarget): void {
    const previous = this.target
    const targetChanged = previous.webContents !== target.webContents
      || previous.targetWebContentsId !== target.targetWebContentsId
      || previous.url !== target.url
    const eventSourceChanged = previous.contentViewElement !== target.contentViewElement

    if (targetChanged) {
      if (this.visible) {
        this.stopFindInPage('clearSelection', previous.webContents)
        this.closeNativeFindPanel()
      } else {
        this.resetFindResultState()
      }
    }

    this.target = target
    if (this.active && (targetChanged || eventSourceChanged)) {
      this.bindFoundInPageListeners()
    }
  }

  runCommand(command: FindCommand, query?: string): void {
    const requestedQuery = query?.trim() ?? ''
    if (command === 'open') {
      if (requestedQuery) this.searchText = requestedQuery
      this.showNativeFindPanel()
      if (requestedQuery || (this.searchText && this.currentFindSessionId === null)) {
        this.runFindInPage(this.searchText, { forward: true, findNext: false })
      }
      return
    }
    if (!this.visible) this.showNativeFindPanel()
    const activeQuery = this.searchText.trim()
    if (!activeQuery) return
    this.runFindInPage(activeQuery, {
      findNext: this.currentFindSessionId !== null,
      forward: command !== 'previous',
    })
  }

  private readonly handleNativeEvent = (event: FindInPageNativeEvent): void => {
    if (event.sessionId !== FIND_SESSION_ID) return
    if (event.action === 'close') {
      this.stopFindInPage('keepSelection')
      this.closeNativeFindPanel()
      return
    }
    const nextValue = event.value ?? this.searchText
    if (event.action === 'query-changed') {
      this.searchText = nextValue
      if (nextValue) {
        this.runFindInPage(nextValue, { forward: true, findNext: false })
      } else {
        this.stopFindInPage()
        this.updateNativeFindPanel({
          value: '',
          matchCount: null,
          activeMatchOrdinal: null,
        })
      }
      return
    }
    if (event.action === 'next') {
      this.runFindInPage(nextValue, { forward: true, findNext: true })
      return
    }
    if (event.action === 'previous') {
      this.runFindInPage(nextValue, { forward: false, findNext: true })
    }
  }

  private readonly handleFindCommand = (event: Event): void => {
    const detail = (event as CustomEvent<FindCommandEventDetail>).detail
    if (!detail?.command) return
    this.runCommand(detail.command, detail.query)
  }

  private readonly handleLayoutChange = (): void => {
    this.updateNativeFindPanel()
  }

  private readonly handleFoundInPage = (event: Event): void => {
    // A PDF search can finish after Escape or a tab switch. It must not
    // resurrect counters from a closed session when Find is reopened.
    if (!this.visible || this.currentFindSessionId === null) return
    const result = getFoundInPageResult(event)
    if (!result) return
    const resultRequestId = firstFiniteNumber(result.requestId)
    const nextResultMatchCount = firstNonNegativeFiniteNumber(
      result.matches,
      result.matchCount,
      result.totalMatches,
    )
    const nextActiveMatch = firstNonNegativeFiniteNumber(
      result.activeMatchOrdinal,
      result.activeMatch,
      result.activeOrdinal,
      result.active_match_ordinal,
    )
    const finalUpdate = getFoundInPageFinalUpdate(result)
    if (this.currentFindSessionId === PENDING_FIND_SESSION_ID) return
    if (
      resultRequestId !== null
      && this.currentFindSessionId !== null
      && resultRequestId < this.currentFindSessionId
    ) return
    if (!finalUpdate && (nextActiveMatch === null || nextResultMatchCount === 1)) return

    const previousResult = this.result
    const resolvedMatchCount = nextResultMatchCount ?? previousResult.matchCount
    let resolvedActiveMatch = nextActiveMatch ?? previousResult.activeMatchOrdinal
    if (
      resolvedActiveMatch === null
      && finalUpdate
      && resolvedMatchCount !== null
    ) resolvedActiveMatch = 0
    if (resolvedMatchCount === null || resolvedActiveMatch === null) return
    if (
      previousResult.matchCount !== null
      && previousResult.matchCount > 0
      && resolvedMatchCount === 1
      && !finalUpdate
      && previousResult.activeMatchOrdinal === resolvedActiveMatch
    ) return

    this.result = {
      requestId: resultRequestId,
      matchCount: resolvedMatchCount,
      activeMatchOrdinal: resolvedActiveMatch,
      finalUpdate,
    }
    this.updateNativeFindPanel({
      matchCount: resolvedMatchCount,
      activeMatchOrdinal: resolvedActiveMatch,
    })
  }

  private bindFoundInPageListeners(): void {
    this.detachFoundInPageListeners?.()
    this.detachFoundInPageListeners = null
    if (!this.active) return
    const sources = new Set<FindInPageEventSource>()
    if (this.target.webContents) sources.add(this.target.webContents)
    if (this.target.contentViewElement) sources.add(this.target.contentViewElement)
    if (sources.size === 0) return
    for (const source of sources) {
      source.addEventListener('found-in-page', this.handleFoundInPage)
    }
    this.detachFoundInPageListeners = () => {
      for (const source of sources) {
        source.removeEventListener('found-in-page', this.handleFoundInPage)
      }
    }
  }

  private resetFindResultState(): void {
    this.findRequestGeneration += 1
    this.currentFindSessionId = null
    this.result = EMPTY_FIND_RESULT_STATE
  }

  private trackFindRequest(
    requestIdOrPromise: Promise<number> | number | undefined,
    mode: 'new-session' | 'find-next',
  ): void {
    const requestGeneration = mode === 'new-session'
      ? ++this.findRequestGeneration
      : this.findRequestGeneration
    void Promise.resolve(requestIdOrPromise)
      .then((requestId) => {
        if (
          typeof requestId !== 'number'
          || !Number.isFinite(requestId)
          || requestId <= 0
        ) return
        if (
          mode === 'new-session'
          && requestGeneration === this.findRequestGeneration
        ) this.currentFindSessionId = requestId
      })
      .catch(() => {
        // Destroyed or navigating guests can reject while focus is changing.
      })
  }

  private stopFindInPage(
    action: FindStopAction = 'clearSelection',
    webContents: WebContentsHandle | null = this.target.webContents,
  ): void {
    this.resetFindResultState()
    try {
      const findableWebContents = webContents as FindableWebContentsHandle | null
      findableWebContents?.find?.stop?.(action)
    } catch {
      // Best-effort cleanup when the guest has navigated or been destroyed.
    }
  }

  private runFindInPage(
    text: string,
    options?: { forward?: boolean; findNext?: boolean },
  ): void {
    const query = text.replace(/\r/g, '')
    const webContents = this.target.webContents as FindableWebContentsHandle | null
    if (!query.trim() || !webContents?.find?.start) return
    if (!options?.findNext) {
      this.searchText = text
      this.resetFindResultState()
      this.currentFindSessionId = PENDING_FIND_SESSION_ID
      this.updateNativeFindPanel({
        value: text,
        matchCount: null,
        activeMatchOrdinal: null,
      })
    }
    try {
      const forward = options?.forward !== false
      if (!options?.findNext) webContents.find.stop?.('clearSelection')
      const request = options?.findNext
        ? webContents.find.next?.(query, { forward })
        : webContents.find.start(query, { forward })
      this.trackFindRequest(request, options?.findNext ? 'find-next' : 'new-session')
    } catch {
      // Ignore transient failures from destroyed or navigating WebContents.
    }
  }

  private showNativeFindPanel(): void {
    const generation = ++this.presentationGeneration
    this.visible = true
    void Promise.resolve(this.host.show({
      sessionId: FIND_SESSION_ID,
      targetWebContentsId: this.target.targetWebContentsId ?? undefined,
      viewportRect: this.viewportRect(),
      value: this.searchText,
      matchCount: toNativeFindResultCount(this.result.matchCount),
      activeMatchOrdinal: toNativeFindResultCount(this.result.activeMatchOrdinal),
    })).then((shown) => {
      if (generation === this.presentationGeneration && !shown) this.visible = false
    }).catch(() => {
      if (generation === this.presentationGeneration) this.visible = false
    })
  }

  private closeNativeFindPanel(): void {
    if (!this.visible) return
    this.presentationGeneration += 1
    this.visible = false
    void Promise.resolve(this.host.hide(FIND_SESSION_ID)).catch(() => {})
  }

  private updateNativeFindPanel(
    overrides: {
      value?: string
      matchCount?: number | null
      activeMatchOrdinal?: number | null
      viewportRect?: FindInPageRect
    } = {},
  ): void {
    if (!this.visible) return
    const matchCount = overrides.matchCount !== undefined
      ? overrides.matchCount
      : this.result.matchCount
    const activeMatchOrdinal = overrides.activeMatchOrdinal !== undefined
      ? overrides.activeMatchOrdinal
      : this.result.activeMatchOrdinal
    void Promise.resolve(this.host.update({
      sessionId: FIND_SESSION_ID,
      targetWebContentsId: this.target.targetWebContentsId ?? undefined,
      viewportRect: overrides.viewportRect ?? this.viewportRect(),
      value: overrides.value ?? this.searchText,
      matchCount: toNativeFindResultCount(matchCount),
      activeMatchOrdinal: toNativeFindResultCount(activeMatchOrdinal),
    })).catch(() => {})
  }

  private viewportRect(): FindInPageRect {
    try {
      return this.target.getViewportRect()
    } catch {
      return EMPTY_VIEWPORT_RECT
    }
  }
}

export const rendererFindInPageService = new RendererFindInPageService()
