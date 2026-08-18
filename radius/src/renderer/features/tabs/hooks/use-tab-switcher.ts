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
import type {
  BrowserTab,
  BrowserTabSelectionOptions,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'
import type {
  TabSlotLeaf,
  TabSlotNode,
  TabSlotView,
} from '@renderer/features/tabs/lib/tab-slots'
import { getBrowserTabChromeTitle } from '@renderer/features/tabs/lib/browser-tab-title'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'

interface UseTabSwitcherOptions {
  tabs: BrowserTab[]
  tabGroups: readonly TabGroup[]
  tabSlots: TabSlotView[]
  activeTabId: number | null
  setActiveTab: (tabId: number, options?: BrowserTabSelectionOptions) => void | Promise<void>
  setHighlightedTabId: (tabId: number | null) => void
  getContentViewElement: () => Element | null
  getWebContentsById: (tabId: number | null | undefined) => WebContentsHandle | null
}
const MAX_VISIBLE_TABS = 10

interface SwitcherTarget {
  slotId: string
  tabId: number
  focusedCellId: string | null
}

interface SwitcherEntry {
  slot: TabSlotView
  tabs: BrowserTab[]
  target: SwitcherTarget
  targetTab: BrowserTab
}

function selectTargetLeaf(
  leaves: readonly TabSlotLeaf[],
  activity: ReadonlyMap<number, number>,
  activeTabId: number | null,
): TabSlotLeaf | null {
  if (leaves.length === 0) return null
  const activeLeaf = activeTabId === null
    ? null
    : leaves.find((leaf) => leaf.tabId === activeTabId) ?? null
  if (activeLeaf) return activeLeaf

  let targetLeaf: TabSlotLeaf | null = leaves[0] ?? null
  if (!targetLeaf) return null
  let targetActivity = activity.get(targetLeaf.tabId) ?? 0
  for (const leaf of leaves.slice(1)) {
    const leafActivity = activity.get(leaf.tabId) ?? 0
    if (leafActivity > targetActivity) {
      targetLeaf = leaf
      targetActivity = leafActivity
    }
  }
  return targetLeaf
}

function selectMostRecentEntries(
  tabSlots: TabSlotView[],
  tabs: BrowserTab[],
  activity: ReadonlyMap<number, number>,
  activeTabId: number | null,
): SwitcherEntry[] {
  const tabsById = new Map(tabs.map((tab) => [tab.tabId, tab]))
  const indexed = tabSlots
    .map((slot, index): { entry: SwitcherEntry; index: number; ts: number } | null => {
      const liveLeaves = slot.leaves.filter((leaf) => tabsById.has(leaf.tabId))
      const slotTabs = liveLeaves
        .map((leaf) => tabsById.get(leaf.tabId))
        .filter((tab): tab is BrowserTab => Boolean(tab))
      if (slotTabs.length === 0) return null
      const targetLeaf = selectTargetLeaf(liveLeaves, activity, activeTabId)
      if (!targetLeaf) return null
      const targetTab = tabsById.get(targetLeaf.tabId)
      if (!targetTab) return null
      const ts = Math.max(...slotTabs.map((tab) => activity.get(tab.tabId) ?? 0))
      return {
        entry: {
          slot,
          tabs: slotTabs,
          target: {
            slotId: slot.slotId,
            tabId: targetTab.tabId,
            focusedCellId: targetLeaf.id,
          },
          targetTab,
        },
        index,
        ts,
      }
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

function buildTabGroupByTabId(tabGroups: readonly TabGroup[]): Map<number, TabGroup> {
  const tabGroupByTabId = new Map<number, TabGroup>()
  for (const group of tabGroups) {
    for (const tabId of group.tabIds) {
      tabGroupByTabId.set(tabId, group)
    }
  }
  return tabGroupByTabId
}

function getSwitcherEntryGroupName(
  tabs: readonly BrowserTab[],
  tabGroupByTabId: ReadonlyMap<number, TabGroup>,
): string | undefined {
  for (const tab of tabs) {
    const name = tabGroupByTabId.get(tab.tabId)?.name.trim()
    if (name) return name
  }
  return undefined
}

function buildSwitcherTabs(
  entries: SwitcherEntry[],
  tabGroups: readonly TabGroup[],
): TabSwitcherTab[] {
  const tabGroupByTabId = buildTabGroupByTabId(tabGroups)
  return entries.map(({ slot, tabs, targetTab }) => {
    const tab = targetTab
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
      groupName: getSwitcherEntryGroupName(tabs, tabGroupByTabId),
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
  orderedTargets: SwitcherTarget[]
}
export function useTabSwitcher(options: UseTabSwitcherOptions): void {
  const optionsRef = React.useRef(options)
  optionsRef.current = options
  const sessionRef = React.useRef<SessionState | null>(null)
  const tabActivityRef = React.useRef<Map<number, number>>(new Map())

  const updateHighlightedTab = React.useCallback((state: SessionState | null) => {
    const target = state ? state.orderedTargets[state.selectedIndex] ?? null : null
    optionsRef.current.setHighlightedTabId(target?.tabId ?? null)
  }, [])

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
      const orderedSlotIds = state.orderedTargets.map((target) => target.slotId)
      const orderedSet = new Set(orderedSlotIds)
      const sessionEntries = selectMostRecentEntries(
        opts.tabSlots,
        opts.tabs,
        tabActivityRef.current,
        opts.activeTabId,
      )
        .filter((entry) => orderedSet.has(entry.slot.slotId))
        .sort((a, b) => orderedSlotIds.indexOf(a.slot.slotId) - orderedSlotIds.indexOf(b.slot.slotId))
      const tabs = buildSwitcherTabs(sessionEntries, opts.tabGroups)
      try {
        await window.browserShell.updateTabSwitcher({
          sessionId: state.sessionId,
          tabs,
          selectedIndex: state.selectedIndex,
        })
      } catch {
        // Native side may have torn down between calls.
      }
    }
    const sendIndex = async (state: SessionState) => {
      try {
        await window.browserShell.setTabSwitcherIndex({
          sessionId: state.sessionId,
          selectedIndex: state.selectedIndex,
        })
      } catch {
        // Native side may have torn down between calls.
      }
    }
    const closeSession = async (commit: boolean) => {
      const state = sessionRef.current
      if (!state) {
        return
      }
      sessionRef.current = null
      updateHighlightedTab(null)
      try {
        await window.browserShell.endTabSwitcher({ sessionId: state.sessionId })
      } catch {
        // Native side may have already torn down the session.
      }
      if (commit) {
        const target = state.orderedTargets[state.selectedIndex]
        if (target) {
          try {
            await Promise.resolve(optionsRef.current.setActiveTab(target.tabId, {
              focusedCellId: target.focusedCellId,
              forceFocus: true,
            }))
          } catch {
            // Ignore: committing should not leave a stale native overlay around.
          }
        }
      }
    }
    const advance = async (shiftKey: boolean) => {
      const direction: 1 | -1 = shiftKey ? -1 : 1
      const opts = optionsRef.current
      if (sessionRef.current) {
        const state = sessionRef.current
        const count = state.orderedTargets.length
        if (count === 0) {
          return
        }
        state.selectedIndex = (state.selectedIndex + direction + count) % count
        updateHighlightedTab(state)
        void sendIndex(state)
        return
      }

      // Pick the most-recently-used tabs (capped at MAX_VISIBLE_TABS).
      // Always include the active tab so the user has an anchor.
      const visibleEntries = selectMostRecentEntries(
        opts.tabSlots,
        opts.tabs,
        tabActivityRef.current,
        opts.activeTabId,
      )
      if (visibleEntries.length < 2) {
        return
      }
      const orderedTargets = visibleEntries.map((entry) => entry.target)
      const activeId = opts.activeTabId
      const activeSlot = visibleEntries.find((entry) =>
        entry.tabs.some((tab) => tab.tabId === activeId),
      )
      const activeIndex = activeSlot
        ? Math.max(0, visibleEntries.indexOf(activeSlot))
        : 0
      const initialIndex =
        (activeIndex + direction + orderedTargets.length) % orderedTargets.length
      const sessionId = generateSessionId()
      const state: SessionState = {
        sessionId,
        selectedIndex: initialIndex,
        orderedTargets,
      }
      sessionRef.current = state
      const switcherTabs = buildSwitcherTabs(visibleEntries, opts.tabGroups)
      let opened = false
      try {
        opened = await window.browserShell.startTabSwitcher({
          sessionId,
          tabs: switcherTabs,
          selectedIndex: state.selectedIndex,
        })
      } catch {
        opened = false
      }
      if (!opened) {
        if (sessionRef.current?.sessionId === sessionId) {
          sessionRef.current = null
        }
        return
      }
      if (sessionRef.current?.sessionId !== sessionId) {
        // Session was already cancelled while start was in flight. Close the
        // native overlay so it doesn't linger.
        updateHighlightedTab(null)
        try {
          await window.browserShell.endTabSwitcher({ sessionId })
        } catch {
          // Native side may have already torn down the session.
        }
        return
      }
      updateHighlightedTab(state)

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
        if (refreshed && activeTab && sessionRef.current?.sessionId === sessionId) {
          await sendUpdate(sessionRef.current)
        }
      }
    }
    const handleInputEvent = (event: TabSwitcherInputEvent) => {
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
    return () => {
      unsubscribe()
      if (sessionRef.current) {
        void closeSession(false)
      }
    }
  }, [updateHighlightedTab])
}
