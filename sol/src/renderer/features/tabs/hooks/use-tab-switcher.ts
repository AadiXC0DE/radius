import * as React from 'react'

import {
  ensureFaviconDataUri,
  getCachedFaviconDataUri,
  prefetchFavicons,
} from '@renderer/shared/lib/favicon-cache'
import {
  captureActiveTabThumbnail,
} from '@renderer/features/tabs/lib/tab-thumbnails'
import {
  ensureTabPreviewSource,
  getCachedTabPreviewSource,
  isTabPreviewIdentityForTab,
  setLiveCapturedTabPreviewSource,
  type TabPreviewIdentity,
} from '@renderer/features/tabs/lib/web-contents-preview'
import type {
  TabSwitcherInputEvent,
  TabSwitcherPreviewLayout,
  TabSwitcherTab,
} from '@shared/tabs/tab-switcher'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type { TabSlotNode, TabSlotView } from '@renderer/features/tabs/lib/tab-slots'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'

interface UseTabSwitcherOptions {
  tabs: BrowserTab[]
  tabSlots: TabSlotView[]
  activeTabId: number | null
  setActiveTab: (tabId: number) => void | Promise<void>
  getContentViewElement: () => Element | null
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
}

const MAX_VISIBLE_TABS = 10

interface SwitcherEntry {
  slot: TabSlotView
  tabs: BrowserTab[]
  leadTab: BrowserTab
}

function selectMostRecentEntries(
  tabSlots: TabSlotView[],
  tabs: BrowserTab[],
  activity: ReadonlyMap<number, number>,
): SwitcherEntry[] {
  const tabsById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  const indexed = tabSlots
    .map((slot, index): { entry: SwitcherEntry; index: number; ts: number } | null => {
      const slotTabs = slot.leaves
        .map((leaf) => tabsById.get(leaf.tabId))
        .filter((tab): tab is BrowserTab => Boolean(tab))
      const leadTab = slotTabs[0]
      if (!leadTab) return null
      const ts = Math.max(...slotTabs.map((tab) => activity.get(tab.tabId) ?? 0))
      return { entry: { slot, tabs: slotTabs, leadTab }, index, ts }
    })
    .filter((entry): entry is { entry: SwitcherEntry; index: number; ts: number } => Boolean(entry))

  indexed.sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts
    return a.index - b.index
  })
  return indexed.slice(0, MAX_VISIBLE_TABS).map((entry) => entry.entry)
}

function getTabTitle(tab: BrowserTab): string {
  return getBrowserTabChromeTitle(tab)
}

function buildSlotTitle(node: TabSlotNode, tabsById: ReadonlyMap<number, BrowserTab>): string {
  if (node.kind === 'leaf') {
    const tab = tabsById.get(node.tabId)
    return tab ? getTabTitle(tab) : 'New Tab'
  }
  const separator = node.axis === 'horizontal' ? ' | ' : ' / '
  return node.children.map((child) => buildSlotTitle(child, tabsById)).join(separator)
}

function buildPreviewLayout(
  node: TabSlotNode,
  tabsById: ReadonlyMap<number, BrowserTab>,
): TabSwitcherPreviewLayout {
  if (node.kind === 'leaf') {
    const tab = tabsById.get(node.tabId)
    return {
      kind: 'leaf',
      tabId: node.tabId,
      preview: tab ? getCachedTabPreviewSource(tab)?.previewDataUri : undefined,
    }
  }
  return {
    kind: 'split',
    axis: node.axis,
    children: node.children.map((child) => buildPreviewLayout(child, tabsById)),
    sizes: node.sizes ? [...node.sizes] : undefined,
  }
}

function buildSwitcherTabs(entries: SwitcherEntry[]): TabSwitcherTab[] {
  return entries.map(({ slot, tabs, leadTab }) => {
    const tab = leadTab
    const rawFavicon = tab.favicons[0]
    const nativePreview = getCachedTabPreviewSource(tab)
    const preview = nativePreview?.previewDataUri
    const tabsById = new Map(tabs.map((entry) => [entry.tabId, entry]))
    return {
      tabId: tab.tabId,
      webContentsId: tab.webContentsId,
      slotId: slot.slotId,
      tabIds: tabs.map((entry) => entry.tabId),
      title: slot.split ? buildSlotTitle(slot.root, tabsById) : getTabTitle(tab),
      url: tab.url || '',
      favicon: getCachedFaviconDataUri(rawFavicon),
      thumbnail: nativePreview?.thumbnailDataUri ?? getCachedFaviconDataUri(rawFavicon),
      preview,
      previewLayout: slot.split ? buildPreviewLayout(slot.root, tabsById) : undefined,
      labelItems: slot.split
        ? tabs.map((entry) => ({
            tabId: entry.tabId,
            title: getTabTitle(entry),
            favicon: getCachedFaviconDataUri(entry.favicons[0]),
          }))
        : undefined,
    }
  })
}

function isCurrentPreviewIdentity(
  tabs: readonly BrowserTab[],
  identity: TabPreviewIdentity,
): boolean {
  const current = tabs.find((tab) => tab.tabId === identity.tabId)
  return current ? isTabPreviewIdentityForTab(current, identity) : false
}

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-switcher:${crypto.randomUUID()}`
  }
  return `tab-switcher:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

interface SessionState {
  sessionId: string
  selectedIndex: number
  orderedTabIds: number[]
}

// #region DEBUG
function debugTabSwitcherError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function debugTabSwitcherSession(state: SessionState | null) {
  return state
    ? {
        orderedTabIds: state.orderedTabIds,
        selectedIndex: state.selectedIndex,
        selectedTabId: state.orderedTabIds[state.selectedIndex] ?? null,
        sessionId: state.sessionId,
      }
    : null
}

function debugTabSwitcherLog(
  hypothesis: string,
  event: string,
  data: Record<string, unknown> = {},
): void {
  try {
    if (typeof window === 'undefined') return
    const writePromise = window.browserShell.logTabSwitcherDebug?.({
      hypothesis,
      event,
      data: {
        activeElementTag:
          document.activeElement instanceof HTMLElement
            ? document.activeElement.tagName
            : document.activeElement?.nodeName ?? null,
        locationHref: window.location.href,
        performanceNow: window.performance.now(),
        ...data,
      },
    })
    void writePromise?.catch(() => {
      // Debug logging must never affect the tab switcher.
    })
  } catch {
    // Debug logging must never affect the tab switcher.
  }
}
// #endregion DEBUG

export function useTabSwitcher(options: UseTabSwitcherOptions): void {
  const optionsRef = React.useRef(options)
  optionsRef.current = options

  const sessionRef = React.useRef<SessionState | null>(null)
  const tabActivityRef = React.useRef<Map<number, number>>(new Map())

  // Track when each tab was last active so the switcher can show the
  // most-recently-used tabs first.
  React.useEffect(() => {
    if (options.activeTabId !== null && options.activeTabId !== undefined) {
      tabActivityRef.current.set(options.activeTabId, Date.now())
    }
    const liveIds = new Set(options.tabs.map((tab) => tab.tabId))
    for (const tabId of Array.from(tabActivityRef.current.keys())) {
      if (!liveIds.has(tabId)) {
        tabActivityRef.current.delete(tabId)
      }
    }
  }, [options.activeTabId, options.tabs])

  // Resolve favicons to data URIs as tabs change so the switcher overlay can
  // show them immediately when Ctrl+Tab fires.
  React.useEffect(() => {
    prefetchFavicons(options.tabs.map((tab) => tab.favicons[0]))
  }, [options.tabs])

  React.useEffect(() => {
    const sendUpdate = async (state: SessionState) => {
      const opts = optionsRef.current
      // Keep the displayed list locked to the order we picked at session
      // start so the layout doesn't shuffle while the user is cycling.
      const orderedSet = new Set(state.orderedTabIds)
      const sessionEntries = selectMostRecentEntries(opts.tabSlots, opts.tabs, tabActivityRef.current)
        .filter((entry) => orderedSet.has(entry.leadTab.tabId))
        .sort((a, b) => state.orderedTabIds.indexOf(a.leadTab.tabId) - state.orderedTabIds.indexOf(b.leadTab.tabId))
      const tabs = buildSwitcherTabs(sessionEntries)
      // #region DEBUG
      debugTabSwitcherLog('H4', 'sendUpdate.enter', {
        builtTabIds: tabs.map((tab) => tab.tabId),
        session: debugTabSwitcherSession(state),
      })
      // #endregion DEBUG
      try {
        const ok = await window.browserShell.updateTabSwitcher({
          sessionId: state.sessionId,
          tabs,
          selectedIndex: state.selectedIndex,
        })
        // #region DEBUG
        debugTabSwitcherLog('H4', 'sendUpdate.result', {
          ok,
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
      } catch {
        // #region DEBUG
        debugTabSwitcherLog('H4', 'sendUpdate.error', {
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
        // Ignore: native side may have torn down between calls.
      }
    }

    const sendIndex = async (state: SessionState) => {
      // #region DEBUG
      debugTabSwitcherLog('H2', 'sendIndex.enter', {
        session: debugTabSwitcherSession(state),
      })
      // #endregion DEBUG
      try {
        const ok = await window.browserShell.setTabSwitcherIndex({
          sessionId: state.sessionId,
          selectedIndex: state.selectedIndex,
        })
        // #region DEBUG
        debugTabSwitcherLog('H2', 'sendIndex.result', {
          ok,
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
      } catch {
        // #region DEBUG
        debugTabSwitcherLog('H2', 'sendIndex.error', {
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
        // Ignore.
      }
    }

    const closeSession = async (commit: boolean) => {
      const state = sessionRef.current
      // #region DEBUG
      debugTabSwitcherLog(commit ? 'H5' : 'H1', 'closeSession.enter', {
        commit,
        session: debugTabSwitcherSession(state),
      })
      // #endregion DEBUG
      if (!state) {
        // #region DEBUG
        debugTabSwitcherLog(commit ? 'H5' : 'H1', 'closeSession.noSession', {
          commit,
        })
        // #endregion DEBUG
        return
      }
      sessionRef.current = null

      try {
        const ok = await window.browserShell.endTabSwitcher({ sessionId: state.sessionId })
        // #region DEBUG
        debugTabSwitcherLog('H4', 'closeSession.endResult', {
          commit,
          ok,
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
      } catch (error) {
        // #region DEBUG
        debugTabSwitcherLog('H4', 'closeSession.endError', {
          commit,
          error: debugTabSwitcherError(error),
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
        // Ignore.
      }

      if (commit) {
        const tabId = state.orderedTabIds[state.selectedIndex]
        // #region DEBUG
        debugTabSwitcherLog('H5', 'closeSession.commitTarget', {
          session: debugTabSwitcherSession(state),
          tabId: tabId ?? null,
        })
        // #endregion DEBUG
        if (tabId !== undefined) {
          try {
            await Promise.resolve(optionsRef.current.setActiveTab(tabId))
            // #region DEBUG
            debugTabSwitcherLog('H5', 'closeSession.setActiveTabResult', {
              session: debugTabSwitcherSession(state),
              tabId,
            })
            // #endregion DEBUG
          } catch (error) {
            // #region DEBUG
            debugTabSwitcherLog('H5', 'closeSession.setActiveTabError', {
              error: debugTabSwitcherError(error),
              session: debugTabSwitcherSession(state),
              tabId,
            })
            // #endregion DEBUG
            // Ignore.
          }
        }
      }
    }

    const advance = async (shiftKey: boolean) => {
      const direction: 1 | -1 = shiftKey ? -1 : 1
      const opts = optionsRef.current
      // #region DEBUG
      debugTabSwitcherLog('H2', 'advance.enter', {
        activeTabId: opts.activeTabId,
        currentSession: debugTabSwitcherSession(sessionRef.current),
        shiftKey,
        tabCount: opts.tabs.length,
        tabSlotCount: opts.tabSlots.length,
      })
      // #endregion DEBUG

      if (sessionRef.current) {
        const state = sessionRef.current
        const count = state.orderedTabIds.length
        if (count === 0) {
          // #region DEBUG
          debugTabSwitcherLog('H2', 'advance.existingSessionEmpty', {
            session: debugTabSwitcherSession(state),
            shiftKey,
          })
          // #endregion DEBUG
          return
        }
        state.selectedIndex = (state.selectedIndex + direction + count) % count
        // #region DEBUG
        debugTabSwitcherLog('H2', 'advance.existingSessionNextIndex', {
          direction,
          session: debugTabSwitcherSession(state),
          shiftKey,
        })
        // #endregion DEBUG
        void sendIndex(state)
        return
      }

      // Pick the most-recently-used tabs (capped at MAX_VISIBLE_TABS).
      // Always include the active tab so the user has an anchor.
      const visibleEntries = selectMostRecentEntries(opts.tabSlots, opts.tabs, tabActivityRef.current)
      if (visibleEntries.length < 2) {
        // #region DEBUG
        debugTabSwitcherLog('H2', 'advance.notEnoughEntries', {
          activeTabId: opts.activeTabId,
          visibleEntryCount: visibleEntries.length,
        })
        // #endregion DEBUG
        return
      }

      const orderedTabIds = visibleEntries.map((entry) => entry.leadTab.tabId)
      const activeId = opts.activeTabId
      const activeSlot = visibleEntries.find((entry) =>
        entry.tabs.some((tab) => tab.tabId === activeId),
      )
      const activeIndex = activeSlot
        ? Math.max(0, orderedTabIds.indexOf(activeSlot.leadTab.tabId))
        : 0
      const initialIndex =
        (activeIndex + direction + orderedTabIds.length) % orderedTabIds.length

      const sessionId = generateSessionId()
      const state: SessionState = {
        sessionId,
        selectedIndex: initialIndex,
        orderedTabIds,
      }
      sessionRef.current = state

      const switcherTabs = buildSwitcherTabs(visibleEntries)
      // #region DEBUG
      debugTabSwitcherLog('H2', 'advance.startSession.enter', {
        activeId,
        activeIndex,
        initialIndex,
        session: debugTabSwitcherSession(state),
        switcherTabIds: switcherTabs.map((tab) => tab.tabId),
      })
      // #endregion DEBUG
      let opened = false
      try {
        opened = await window.browserShell.startTabSwitcher({
          sessionId,
          tabs: switcherTabs,
          selectedIndex: state.selectedIndex,
        })
        // #region DEBUG
        debugTabSwitcherLog('H4', 'advance.startSession.result', {
          opened,
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
      } catch (error) {
        // #region DEBUG
        debugTabSwitcherLog('H4', 'advance.startSession.error', {
          error: debugTabSwitcherError(error),
          session: debugTabSwitcherSession(state),
        })
        // #endregion DEBUG
        opened = false
      }
      if (!opened) {
        if (sessionRef.current?.sessionId === sessionId) {
          sessionRef.current = null
        }
        // #region DEBUG
        debugTabSwitcherLog('H4', 'advance.startSession.notOpened', {
          currentSession: debugTabSwitcherSession(sessionRef.current),
          sessionId,
        })
        // #endregion DEBUG
        return
      }
      if (sessionRef.current?.sessionId !== sessionId) {
        // Session was already cancelled while start was in flight. Close the
        // native overlay so it doesn't linger.
        // #region DEBUG
        debugTabSwitcherLog('H2', 'advance.startSession.sessionChanged', {
          currentSession: debugTabSwitcherSession(sessionRef.current),
          sessionId,
        })
        // #endregion DEBUG
        try {
          const ok = await window.browserShell.endTabSwitcher({ sessionId })
          // #region DEBUG
          debugTabSwitcherLog('H4', 'advance.startSession.cleanupResult', {
            ok,
            sessionId,
          })
          // #endregion DEBUG
        } catch (error) {
          // #region DEBUG
          debugTabSwitcherLog('H4', 'advance.startSession.cleanupError', {
            error: debugTabSwitcherError(error),
            sessionId,
          })
          // #endregion DEBUG
          // Ignore.
        }
        return
      }

      // Preview capture can be slow for inactive/unbound WebContents. Do not
      // block the shortcut opening on it; update the native overlay when the
      // previews arrive.
      void Promise.allSettled(
        visibleEntries.flatMap((entry) => entry.tabs).map((tab) =>
          ensureTabPreviewSource(opts.getWebContentsById(tab.tabId), tab, {
            isCurrentIdentity: (identity) =>
              isCurrentPreviewIdentity(optionsRef.current.tabs, identity),
          }),
        ),
      ).then(() => {
        // #region DEBUG
        debugTabSwitcherLog('H4', 'advance.previewSources.settled', {
          currentSession: debugTabSwitcherSession(sessionRef.current),
          sessionId,
        })
        // #endregion DEBUG
        if (sessionRef.current?.sessionId === sessionId) {
          void sendUpdate(sessionRef.current)
        }
      })

      // Resolve any URL-based favicons to data URIs so they actually render
      // in the native overlay, then push an update with the populated set.
      const faviconUrls = visibleEntries
        .flatMap((entry) => entry.tabs)
        .map((tab) => tab.favicons[0])
        .filter(Boolean)
      const faviconResults = await Promise.all(
        faviconUrls.map((url) => ensureFaviconDataUri(url)),
      )
      const anyFaviconResolved = faviconResults.some((value) => Boolean(value))
      // #region DEBUG
      debugTabSwitcherLog('H4', 'advance.favicons.resolved', {
        anyFaviconResolved,
        currentSession: debugTabSwitcherSession(sessionRef.current),
        faviconCount: faviconUrls.length,
        sessionId,
      })
      // #endregion DEBUG
      if (anyFaviconResolved && sessionRef.current?.sessionId === sessionId) {
        await sendUpdate(sessionRef.current)
      }

      // Refresh the active tab's thumbnail in the background, then push a
      // follow-up update so the overlay reflects the freshest snapshot.
      if (activeId) {
        const activeTab = optionsRef.current.tabs.find((tab) => tab.tabId === activeId)
        const refreshed = await captureActiveTabThumbnail(
          opts.getContentViewElement() as
            | Parameters<typeof captureActiveTabThumbnail>[0]
            | null,
          activeId,
        )
        if (refreshed && activeTab) {
          setLiveCapturedTabPreviewSource(activeTab, refreshed)
        }
        // #region DEBUG
        debugTabSwitcherLog('H4', 'advance.activeThumbnail.refreshed', {
          activeId,
          currentSession: debugTabSwitcherSession(sessionRef.current),
          refreshed: Boolean(refreshed),
          sessionId,
        })
        // #endregion DEBUG
        if (refreshed && activeTab && sessionRef.current?.sessionId === sessionId) {
          await sendUpdate(sessionRef.current)
        }
      }
    }

    const handleInputEvent = (event: TabSwitcherInputEvent) => {
      // #region DEBUG
      debugTabSwitcherLog(
        event.kind === 'commit' ? 'H5' : event.kind === 'advance' ? 'H2' : 'H1',
        'inputEvent.received',
        {
          event,
          currentSession: debugTabSwitcherSession(sessionRef.current),
        },
      )
      // #endregion DEBUG
      switch (event.kind) {
        case 'advance':
          void advance(Boolean(event.shiftKey))
          return
        case 'commit':
          void closeSession(true)
          return
        case 'cancel':
          void closeSession(false)
          return
        default:
          return
      }
    }

    const unsubscribe = window.browserShell.onTabSwitcherInput(handleInputEvent)

    const handleBlur = () => {
      // #region DEBUG
      debugTabSwitcherLog('H5', 'window.blurCommit', {
        currentSession: debugTabSwitcherSession(sessionRef.current),
      })
      // #endregion DEBUG
      if (sessionRef.current) {
        void closeSession(true)
      }
    }
    window.addEventListener('blur', handleBlur)

    return () => {
      unsubscribe()
      window.removeEventListener('blur', handleBlur)
      // #region DEBUG
      debugTabSwitcherLog('H1', 'effect.cleanup', {
        currentSession: debugTabSwitcherSession(sessionRef.current),
      })
      // #endregion DEBUG
      if (sessionRef.current) {
        void closeSession(false)
      }
    }
  }, [])
}
