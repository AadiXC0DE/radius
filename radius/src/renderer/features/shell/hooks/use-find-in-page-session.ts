import * as React from 'react'

import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import {
  FIND_COMMAND_EVENT,
  type FindCommandEventDetail,
  firstFiniteNumber,
  firstNonNegativeFiniteNumber,
  getFoundInPageResult,
  getFoundInPageFinalUpdate,
  getViewportRect,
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
    stop?: (action: 'clearSelection' | 'keepSelection' | 'activateSelection') => void
  }
}

const FIND_SESSION_ID = 'browser-shell-find'
const UNKNOWN_FIND_RESULT_COUNT = -1
const PENDING_FIND_SESSION_ID = Number.MAX_SAFE_INTEGER

type FindStopAction = 'clearSelection' | 'keepSelection' | 'activateSelection'

interface FindResultState {
  requestId: number | null
  matchCount: number | null
  activeMatchOrdinal: number | null
  finalUpdate: boolean
}

const EMPTY_FIND_RESULT_STATE: FindResultState = {
  requestId: null,
  matchCount: null,
  activeMatchOrdinal: null,
  finalUpdate: false,
}

function toNativeFindResultCount(value: number | null): number {
  return value ?? UNKNOWN_FIND_RESULT_COUNT
}

export interface UseFindInPageSessionOptions {
  /** Focused cell's bound webContents (target for cv.find). */
  webContents: WebContentsHandle | null
  /** Live `<contentview>` element pulled from the active-contentview
   *  registry. Some Electron builds emit `found-in-page` on the DOM
   *  element instead of the WebContents handle, so we listen on both. */
  contentViewElement: ContentViewElement | null
  /** Lazy getter for the focused cell's content container element,
   *  used to anchor the native panel. Resolved on demand so the
   *  session doesn't need to know about per-cell refs. */
  getContentContainer: () => HTMLElement | null
  /** Focused page URL; closes the panel when it changes during an
   *  active find so search state doesn't leak across navigations. */
  url: string | undefined
}

/**
 * Single window-scoped find-in-page session. One instance lives at the
 * frame level (mounted by `<FindInPageSessionController />`) and
 * retargets its sources whenever the focused cell changes. Owns:
 *
 *   - Visible/match-count state machine
 *   - `cv.find` start/stop calls against the focused WebContents
 *   - Native panel show/update/hide IPC
 *   - `found-in-page` event subscription on both the WebContents and
 *     the contentview element (event surface migrated mid-fork)
 *   - Window resize -> panel layout sync
 *   - URL change -> close-and-reset behavior
 *   - Window-level `browser-shell:find-command` listener (since this
 *     is the one session in the window, no `isFocused` guard needed)
 */
export function useFindInPageSession({
  webContents,
  contentViewElement,
  getContentContainer,
  url,
}: UseFindInPageSessionOptions): void {
  const findableWebContents = webContents as FindableWebContentsHandle | null
  const [findVisible, setFindVisible] = React.useState(false)
  const findResultRef = React.useRef<FindResultState>(EMPTY_FIND_RESULT_STATE)
  const findSearchTextRef = React.useRef('')
  const currentFindSessionIdRef = React.useRef<number | null>(null)
  const latestFindRequestIdRef = React.useRef<number | null>(null)
  const findRequestGenerationRef = React.useRef(0)
  const previousUrlRef = React.useRef(url)

  const setFindResultState = React.useCallback((nextState: FindResultState) => {
    findResultRef.current = nextState
  }, [])

  const resetFindResultState = React.useCallback(() => {
    findRequestGenerationRef.current += 1
    currentFindSessionIdRef.current = null
    latestFindRequestIdRef.current = null
    setFindResultState(EMPTY_FIND_RESULT_STATE)
  }, [setFindResultState])

  const trackFindRequest = React.useCallback(
    (
      requestIdOrPromise: Promise<number> | number | undefined,
      mode: 'new-session' | 'find-next',
    ) => {
      const requestGeneration =
        mode === 'new-session'
          ? ++findRequestGenerationRef.current
          : findRequestGenerationRef.current
      void Promise.resolve(requestIdOrPromise)
        .then((requestId) => {
          if (
            typeof requestId !== 'number' ||
            !Number.isFinite(requestId) ||
            requestId <= 0
          ) {
            return
          }
          latestFindRequestIdRef.current = Math.max(
            latestFindRequestIdRef.current ?? requestId,
            requestId,
          )
          if (
            mode === 'new-session' &&
            requestGeneration === findRequestGenerationRef.current
          ) {
            currentFindSessionIdRef.current = requestId
          }
        })
        .catch(() => {
          // Best-effort request tracking; destroyed or navigating guests can reject.
        })
    },
    [],
  )

  const stopFindInPage = React.useCallback(
    (action: FindStopAction = 'clearSelection') => {
      resetFindResultState()
      try {
        findableWebContents?.find?.stop?.(action)
      } catch {
        // Best-effort cleanup when the guest has navigated or been destroyed.
      }
    },
    [findableWebContents, resetFindResultState],
  )

  const updateNativeFindPanel = React.useCallback(
    (overrides: {
      value?: string
      matchCount?: number | null
      activeMatchOrdinal?: number | null
      viewportRect?: ReturnType<typeof getViewportRect>
    } = {}) => {
      if (!findVisible) return
      const nextMatchCount =
        overrides.matchCount !== undefined
          ? overrides.matchCount
          : findResultRef.current.matchCount
      const nextActiveMatchOrdinal =
        overrides.activeMatchOrdinal !== undefined
          ? overrides.activeMatchOrdinal
          : findResultRef.current.activeMatchOrdinal
      void window.browserShell.updateFindInPage({
        sessionId: FIND_SESSION_ID,
        viewportRect:
          overrides.viewportRect ?? getViewportRect(getContentContainer()),
        value: overrides.value ?? findSearchTextRef.current,
        matchCount: toNativeFindResultCount(nextMatchCount),
        activeMatchOrdinal: toNativeFindResultCount(nextActiveMatchOrdinal),
      })
    },
    [getContentContainer, findVisible],
  )

  const runFindInPage = React.useCallback(
    (text: string, options?: { forward?: boolean; findNext?: boolean }) => {
      const query = text.replace(/\r/g, '')
      if (!query.trim() || !findableWebContents?.find?.start) return
      if (!options?.findNext) {
        findSearchTextRef.current = text
        resetFindResultState()
        currentFindSessionIdRef.current = PENDING_FIND_SESSION_ID
        updateNativeFindPanel({
          value: text,
          matchCount: null,
          activeMatchOrdinal: null,
        })
      }
      try {
        const forward = options?.forward !== false
        if (!options?.findNext) {
          findableWebContents.find.stop?.('clearSelection')
        }
        const request = options?.findNext
          ? findableWebContents.find.next?.(query, { forward })
          : findableWebContents.find.start(query, { forward })
        trackFindRequest(
          request,
          options?.findNext ? 'find-next' : 'new-session',
        )
      } catch {
        // Ignore transient failures from destroyed or navigating WebContents.
      }
    },
    [
      findableWebContents,
      resetFindResultState,
      trackFindRequest,
      updateNativeFindPanel,
    ],
  )

  const showNativeFindPanel = React.useCallback(() => {
    setFindVisible(true)
    void window.browserShell.showFindInPage({
      sessionId: FIND_SESSION_ID,
      viewportRect: getViewportRect(getContentContainer()),
      value: findSearchTextRef.current,
      matchCount: toNativeFindResultCount(findResultRef.current.matchCount),
      activeMatchOrdinal: toNativeFindResultCount(
        findResultRef.current.activeMatchOrdinal,
      ),
    })
  }, [getContentContainer])

  const closeNativeFindPanel = React.useCallback(() => {
    setFindVisible(false)
    void window.browserShell.hideFindInPage({ sessionId: FIND_SESSION_ID })
  }, [])

  // Native main-process find IPC: query-changed / next / previous / close
  // events flow back here and drive `cv.find` calls + visibility state.
  React.useEffect(() => {
    const unsubscribe = window.browserShell.onFindInPageEvent((event) => {
      if (event.sessionId !== FIND_SESSION_ID) return
      if (event.action === 'close') {
        stopFindInPage('keepSelection')
        closeNativeFindPanel()
        return
      }
      const nextValue = event.value ?? findSearchTextRef.current
      if (event.action === 'query-changed') {
        findSearchTextRef.current = nextValue
        if (nextValue) {
          runFindInPage(nextValue, { forward: true, findNext: false })
        } else {
          stopFindInPage()
          updateNativeFindPanel({
            value: '',
            matchCount: null,
            activeMatchOrdinal: null,
          })
        }
        return
      }
      if (event.action === 'next') {
        runFindInPage(nextValue, { forward: true, findNext: true })
        return
      }
      if (event.action === 'previous') {
        runFindInPage(nextValue, { forward: false, findNext: true })
      }
    })
    return unsubscribe
  }, [closeNativeFindPanel, runFindInPage, stopFindInPage, updateNativeFindPanel])

  // Window keyboard `browser-shell:find-command` events. Single
  // listener for the whole window since there's only one session.
  React.useEffect(() => {
    const handleFindCommand = (event: Event) => {
      const detail = (event as CustomEvent<FindCommandEventDetail>).detail
      const command = detail?.command
      const requestedQuery = detail?.query?.trim() ?? ''
      if (command === 'open') {
        if (requestedQuery) {
          findSearchTextRef.current = requestedQuery
        }
        showNativeFindPanel()
        if (requestedQuery) {
          runFindInPage(requestedQuery, { forward: true, findNext: false })
        }
        return
      }
      showNativeFindPanel()
      const query = findSearchTextRef.current.trim()
      if (!query) return
      runFindInPage(query, {
        findNext: true,
        forward: command !== 'previous',
      })
    }
    window.addEventListener(FIND_COMMAND_EVENT, handleFindCommand)
    return () => {
      window.removeEventListener(FIND_COMMAND_EVENT, handleFindCommand)
    }
  }, [runFindInPage, showNativeFindPanel])

  // `found-in-page` results: subscribe on both sources because the
  // event surface migrated mid-fork. Re-subscribes when the focused
  // element changes.
  React.useEffect(() => {
    if (!findableWebContents && !contentViewElement) return
    const handleFoundInPage = (event: Event) => {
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
      const currentSessionId = currentFindSessionIdRef.current
      if (currentSessionId === PENDING_FIND_SESSION_ID) return
      if (
        resultRequestId !== null &&
        currentSessionId !== null &&
        resultRequestId < currentSessionId
      ) {
        return
      }
      if (
        !finalUpdate &&
        (nextActiveMatch === null || nextResultMatchCount === 1)
      ) {
        return
      }
      const previousResult = findResultRef.current
      const resolvedMatchCount =
        nextResultMatchCount ?? previousResult.matchCount
      let resolvedActiveMatch =
        nextActiveMatch ?? previousResult.activeMatchOrdinal
      if (
        resolvedActiveMatch === null &&
        finalUpdate &&
        resolvedMatchCount !== null
      ) {
        resolvedActiveMatch = 0
      }
      if (resolvedMatchCount === null || resolvedActiveMatch === null) return
      if (
        previousResult.matchCount !== null &&
        previousResult.matchCount > 0 &&
        resolvedMatchCount === 1 &&
        !finalUpdate &&
        previousResult.activeMatchOrdinal === resolvedActiveMatch
      ) {
        return
      }
      const nextState = {
        requestId: resultRequestId,
        matchCount: resolvedMatchCount,
        activeMatchOrdinal: resolvedActiveMatch,
        finalUpdate,
      }
      setFindResultState(nextState)
      updateNativeFindPanel({
        matchCount: resolvedMatchCount,
        activeMatchOrdinal: resolvedActiveMatch,
      })
    }
    findableWebContents?.addEventListener('found-in-page', handleFoundInPage)
    contentViewElement?.addEventListener('found-in-page', handleFoundInPage)
    return () => {
      findableWebContents?.removeEventListener('found-in-page', handleFoundInPage)
      contentViewElement?.removeEventListener('found-in-page', handleFoundInPage)
    }
  }, [
    contentViewElement,
    findableWebContents,
    setFindResultState,
    updateNativeFindPanel,
  ])

  // Window resize -> push the new viewport rect to the native panel.
  React.useEffect(() => {
    if (!findVisible) return
    const handleLayoutChange = () => {
      updateNativeFindPanel()
    }
    window.addEventListener('resize', handleLayoutChange)
    return () => {
      window.removeEventListener('resize', handleLayoutChange)
    }
  }, [findVisible, updateNativeFindPanel])

  // Hide the native panel on unmount when it's still visible.
  React.useEffect(() => {
    if (!findVisible) return
    return () => {
      void window.browserShell.hideFindInPage({ sessionId: FIND_SESSION_ID })
    }
  }, [findVisible])

  // URL change -> close + reset find. Catches both navigations within
  // the focused cell and the focused cell switching to a different tab.
  React.useEffect(() => {
    if (previousUrlRef.current === url) return
    previousUrlRef.current = url
    if (!findVisible) return
    closeNativeFindPanel()
    stopFindInPage()
  }, [closeNativeFindPanel, findVisible, stopFindInPage, url])
}
