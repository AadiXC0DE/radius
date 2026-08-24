// Renderer hook that drives the native tab hover card.
//
// Mirrors the timing of the previous HTML <Tooltip> (500ms hover
// delay before showing) but calls into the macOS NSPanel bridge
// through the preload `browserShell` surface. The native panel is
// the only way to render UI that floats above the embedded Chromium
// contentview — an HTML element can't, because the contentview is
// its own NSView and paints above the renderer.
//
// Cross-window hover bridge:
//   The card lives in its own NSWindow, so when the cursor moves
//   from a tab onto the card the React `onMouseLeave` fires (the
//   cursor exited the tab DOM) — but we want the card to stay open
//   so the user can click the action buttons. The native side fires
//   `card-hover-enter` / `card-hover-leave` events; the hook defers
//   the hide on tab-leave by `LEAVE_GRACE_MS` and cancels it if a
//   `card-hover-enter` arrives. A `card-hover-leave` while the tab
//   is also unhovered hides immediately.

import { useCallback, useEffect, useMemo, useRef } from 'react'

import { ensureFaviconDataUri } from '@renderer/shared/lib/favicon-cache'
import type {
  TabHoverCardButtonAction,
  TabHoverCardPlacement,
  TabHoverCardPreviewItem,
} from '@shared/tab-hover-card/contracts'

const HOVER_DELAY_MS = 500
/**
 * "Warm" delay used when the card is already visible (or was visible
 * very recently). Lets the user sweep across tabs and have the card
 * jump to the new tab without re-paying the 500ms cold-start hover
 * delay — same pattern as the system tooltip on macOS / browsers.
 */
const WARM_DELAY_MS = 0
/**
 * How long the hook stays "warm" after the card hides — i.e. how long
 * a fresh hover counts as a continuation of the previous interaction
 * rather than a cold start.
 */
const WARM_PERSIST_MS = 350
/**
 * Grace window between the cursor leaving the tab and the card being
 * dismissed. Long enough to cross the small visual gap between the
 * tab and the card body without the card flickering away mid-traversal.
 */
const LEAVE_GRACE_MS = 140

function generatePromptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-hover-card:${crypto.randomUUID()}`
  }
  return `tab-hover-card:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

export type TabHoverCardAnchorOffsetY = number | 'anchor-height'

function getAnchorOffsetX(offsetX: number | undefined): number {
  return typeof offsetX === 'number' ? offsetX : 0
}

function getAnchorOffsetY(rect: DOMRect, offsetY: TabHoverCardAnchorOffsetY | undefined): number {
  if (offsetY === 'anchor-height') return rect.height
  return typeof offsetY === 'number' ? offsetY : 0
}

function getScreenAnchorRect(rect: DOMRect, offsetX = 0, offsetY = 0): TabHoverCardShowAnchorRect {
  return {
    x: Math.round(window.screenX + rect.left + offsetX),
    y: Math.round(window.screenY + rect.top + offsetY),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  }
}

type TabHoverCardShowAnchorRect = {
  x: number
  y: number
  width: number
  height: number
}

function getHostFromUrl(url: string): string {
  try {
    return new URL(url || '').host || ''
  } catch {
    return ''
  }
}

function normalizeDiffStats(diffStats: TabHoverCardPreviewItem['diffStats']): TabHoverCardPreviewItem['diffStats'] {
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
  if (typeof payload.bookmarkFilled === 'boolean') {
    return payload.bookmarkFilled
  }
  if (!payload.resolveBookmarkFilled) return false
  try {
    return Boolean(await payload.resolveBookmarkFilled())
  } catch {
    return false
  }
}

export type TabHoverCardActionAnchorRect = TabHoverCardShowAnchorRect

export interface TabHoverCardActionEvent {
  action: TabHoverCardButtonAction
  anchorRect: TabHoverCardActionAnchorRect
  anchorCoordinateSpace: 'view' | 'screen'
  buttonId: string
  splitMenuPlacement: 'below' | 'left'
  tabId: number
}

export interface TabHoverCardPayload {
  tabId: number
  title: string
  url: string
  displayHost?: string | null
  favicon?: string | null
  items?: TabHoverCardPreviewItem[]
  pinned?: boolean
  showChatAction?: boolean
  showBookmarkAction?: boolean
  bookmarkFilled?: boolean
  resolveBookmarkFilled?: () => boolean | Promise<boolean>
  onActionButton?: (event: TabHoverCardActionEvent) => void
  /**
   * Optional anchor point inside `anchorElement` for view-local
   * placement. Sidebar placement uses the element's full screen rect
   * so the native card tracks the actual rendered tab geometry.
   */
  anchorOrigin?: 'bottom-right' | 'element'
  /** Extra horizontal offset in DOM/screen pixels. */
  anchorOffsetX?: number
  /**
   * Extra vertical offset in DOM/screen pixels. Pinned sidebar tabs use
   * `anchor-height` so the right-side native card starts below the tab
   * tile instead of top-aligning with it.
   */
  anchorOffsetY?: TabHoverCardAnchorOffsetY
  /**
   * Optional placement hint — forwarded to the native bridge so the
   * card opens to the right of the anchor (sidebar) instead of below
   * it (top-of-window default).
   */
  placement?: TabHoverCardPlacement
}

export interface TabHoverCardController {
  /**
   * Request the hover card to appear under `anchorElement` for `payload`
   * after the standard hover delay. Replaces any pending request for
   * a different tab.
   */
  requestShow: (anchorElement: HTMLElement, payload: TabHoverCardPayload) => void
  /**
   * Cancel pending shows and dismiss any visible card. If the cursor
   * is currently on the card (or might be about to enter), prefer
   * `scheduleHide()` instead so the card stays open across the gap.
   */
  hide: () => void
  /**
   * Defer the dismissal by `LEAVE_GRACE_MS` so the cursor has time to
   * cross from the tab onto the card. Cancelled by any subsequent
   * `requestShow` or by a native `card-hover-enter` event.
   */
  scheduleHide: () => void
}

export function useTabHoverCard(): TabHoverCardController {
  const promptIdRef = useRef<string | null>(null)
  const showTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Track the tabId that is currently being requested. Used to ignore
  // stale async favicon resolutions when the user moves between tabs
  // before the promise settles.
  const pendingTabIdRef = useRef<number | null>(null)
  const visibleRef = useRef(false)
  // True while the cursor is over the card body (driven by native
  // card-hover-enter / -leave events). Suppresses pending hides so
  // the user can interact with the action buttons.
  const cardHoveredRef = useRef(false)
  // Timestamp (perf.now()) of the moment the card was last visible.
  // Used so a hover within `WARM_PERSIST_MS` after a hide skips the
  // cold-start delay — sweeping across tabs feels instantaneous.
  const lastVisibleAtRef = useRef<number>(-Infinity)
  const activeActionRef = useRef<{
    anchorRect: TabHoverCardActionAnchorRect
    onActionButton?: (event: TabHoverCardActionEvent) => void
    splitMenuPlacement: 'below' | 'left'
    tabId: number
  } | null>(null)

  const ensurePromptId = useCallback(() => {
    if (!promptIdRef.current) {
      promptIdRef.current = generatePromptId()
    }
    return promptIdRef.current
  }, [])

  const clearShowTimer = useCallback(() => {
    if (showTimerRef.current !== null) {
      clearTimeout(showTimerRef.current)
      showTimerRef.current = null
    }
  }, [])

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      clearTimeout(hideTimerRef.current)
      hideTimerRef.current = null
    }
  }, [])

  const performHide = useCallback(() => {
    clearShowTimer()
    clearHideTimer()
    pendingTabIdRef.current = null
    cardHoveredRef.current = false
    activeActionRef.current = null
    if (visibleRef.current && promptIdRef.current) {
      visibleRef.current = false
      // Stamp the moment the card disappears so a re-hover within
      // WARM_PERSIST_MS skips the cold-start delay.
      lastVisibleAtRef.current = performance.now()
      void window.browserShell.hideTabHoverCard({ promptId: promptIdRef.current })
    }
  }, [clearHideTimer, clearShowTimer])

  const scheduleHide = useCallback(() => {
    // If the cursor is already on the card, don't schedule a hide —
    // the native card-hover-leave event will trigger one when the
    // cursor leaves the card body.
    if (cardHoveredRef.current) return
    clearHideTimer()
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      // Re-check: a card-hover-enter event might have arrived after
      // we scheduled but before the timer fired.
      if (cardHoveredRef.current) return
      performHide()
    }, LEAVE_GRACE_MS)
  }, [clearHideTimer, performHide])

  const requestShow = useCallback(
    (anchorElement: HTMLElement, payload: TabHoverCardPayload) => {
      clearShowTimer()
      // Re-entering a tab during the leave grace cancels the dismiss.
      clearHideTimer()
      pendingTabIdRef.current = payload.tabId
      const tabIdAtSchedule = payload.tabId

      // "Warm" path: card is currently visible OR was visible very
      // recently → skip the cold-start delay so sweeping across tabs
      // feels instantaneous. Otherwise wait the full hover delay so
      // a stray pointer crossing the strip doesn't pop a card.
      const now = performance.now()
      const isWarm =
        visibleRef.current ||
        now - lastVisibleAtRef.current <= WARM_PERSIST_MS
      const delay = isWarm ? WARM_DELAY_MS : HOVER_DELAY_MS

      showTimerRef.current = setTimeout(async () => {
        showTimerRef.current = null
        if (pendingTabIdRef.current !== tabIdAtSchedule) return
        const rect = anchorElement.getBoundingClientRect()
        if (!rect || rect.width === 0 || rect.height === 0) return
        const anchorOffsetX = getAnchorOffsetX(payload.anchorOffsetX)
        const anchorOffsetY = getAnchorOffsetY(rect, payload.anchorOffsetY)
        const coordinateSpace = payload.placement === 'right' ? 'screen' : 'view'
        const actionAnchorRect = {
          x: Math.round(rect.left + anchorOffsetX),
          y: Math.round(rect.top + anchorOffsetY),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        }
        const anchorRect = coordinateSpace === 'screen'
          ? getScreenAnchorRect(rect, anchorOffsetX, anchorOffsetY)
          : payload.anchorOrigin === 'bottom-right'
          ? {
              x: rect.right + anchorOffsetX,
              y: rect.bottom + anchorOffsetY,
              // Native treats zero-size rects as empty and falls back to the source view center.
              width: 1,
              height: 1,
            }
          : {
              x: rect.left + anchorOffsetX,
              y: rect.top + anchorOffsetY,
              width: rect.width,
              height: rect.height,
            }

        const [faviconDataUri, bookmarkFilled] = await Promise.all([
          ensureFaviconDataUri(payload.favicon),
          resolveBookmarkFilled(payload),
        ])
        if (pendingTabIdRef.current !== tabIdAtSchedule) return

        const host = payload.displayHost?.trim() || getHostFromUrl(payload.url || '')
        const items = normalizeTabHoverCardPreviewItemsForNative(payload.items, {
          title: payload.title || 'New Tab',
          url: payload.url || '',
          host,
        })

        const promptId = ensurePromptId()
        visibleRef.current = true
        activeActionRef.current = {
          anchorRect: actionAnchorRect,
          onActionButton: payload.onActionButton,
          splitMenuPlacement: payload.placement === 'right' ? 'left' : 'below',
          tabId: payload.tabId,
        }
        try {
          await window.browserShell.showTabHoverCard({
            promptId,
            anchorRect,
            coordinateSpace,
            title: payload.title || 'New Tab',
            url: payload.url || '',
            host,
            faviconDataUri: faviconDataUri ?? null,
            items,
            pinned: payload.pinned === true,
            showChatAction: payload.showChatAction ?? true,
            showBookmarkAction: payload.showBookmarkAction ?? true,
            bookmarkFilled,
            placement: payload.placement,
          })
        } catch (error) {
          console.error('[browser-shell] tab hover card show failed', error)
          visibleRef.current = false
          activeActionRef.current = null
        }
      }, delay)
    },
    [clearHideTimer, clearShowTimer, ensurePromptId],
  )

  // Subscribe once to native card-hover events. They're filtered by
  // promptId so events from a stale card session can't leak into a
  // newer one.
  useEffect(() => {
    const unsubscribe = window.browserShell.onTabHoverCardHover((event) => {
      if (event.promptId !== promptIdRef.current) return
      if (event.hovered) {
        cardHoveredRef.current = true
        // Cursor moved from the tab onto the card — cancel any pending
        // dismiss so the card stays open while the user interacts.
        clearHideTimer()
      } else {
        cardHoveredRef.current = false
        // Cursor left the card. Hide promptly — if they're back on a
        // tab, the next requestShow will cancel this and re-anchor.
        performHide()
      }
    })
    return unsubscribe
  }, [clearHideTimer, performHide])

  useEffect(() => {
    const unsubscribe = window.browserShell.onTabHoverCardButton((event) => {
      if (event.promptId !== promptIdRef.current) return
      const active = activeActionRef.current
      if (!active) return
      const action = event.action ?? 'click'
      const buttonAnchorRect = event.buttonAnchorRect
      active.onActionButton?.({
        action,
        anchorRect: buttonAnchorRect ?? active.anchorRect,
        anchorCoordinateSpace: buttonAnchorRect ? 'screen' : 'view',
        buttonId: String(event.buttonId ?? ''),
        splitMenuPlacement: active.splitMenuPlacement,
        tabId: active.tabId,
      })
      if (action === 'click') {
        performHide()
      }
    })
    return unsubscribe
  }, [performHide])

  // Window-level guards: blur / page hide / unmount all dismiss the
  // card so it never lingers as a stale floating chrome.
  useEffect(() => {
    const onBlur = () => performHide()
    const onPageHide = () => performHide()
    window.addEventListener('blur', onBlur)
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('pagehide', onPageHide)
      performHide()
    }
  }, [performHide])

  return useMemo(
    () => ({ requestShow, hide: performHide, scheduleHide }),
    [performHide, requestShow, scheduleHide],
  )
}
