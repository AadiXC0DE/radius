import * as React from 'react'
import { ChevronDown } from 'lucide-react'

import Tooltip from '@renderer/components/native-tooltip'
import type {
  BrowserTab,
  BrowserTabSelectionOptions,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { BrowserShellRecentlyClosedEntryType } from '@shared/tabs/recently-closed'
import type { TabSearchPopoverPlacement } from '@shared/tab-search/contracts'
import { useBrowserShortcut } from '@renderer/lib/shortcuts/use-browser-shortcut'
import {
  applyTabSearchPopoverResponse,
  buildTabSearchPopoverEntries,
  loadTabSearchRecentlyClosedEntries,
  prefetchTabSearchFavicons,
} from '@renderer/features/tabs/lib/tab-search-menu'

interface TabSearchButtonProps {
  tabs: BrowserTab[]
  activeTabId: number | null
  onAddTab: (url?: string) => void | Promise<unknown>
  onRestoreRecentlyClosedEntry?: (
    target: { id: string; type?: BrowserShellRecentlyClosedEntryType },
  ) => void | Promise<unknown>
  onSelectTab: (
    tabId: number,
    options?: BrowserTabSelectionOptions,
  ) => void | Promise<void>
  /**
   * Where the native popover should appear relative to the chevron.
   *  - `'below'` (default) — used by the top-of-window tab bar.
   *  - `'left'` — used by the sidebar tabs layout so the popover sits
   *    to the left of the chevron rather than dropping into the
   *    contentview area below it.
   */
  placement?: TabSearchPopoverPlacement
  /**
   * Called on every highlight change inside the native popover (mouse
   * hover or arrow-key navigation). The TabsBar uses this to mirror
   * the popover's highlight onto the React tab strip's hover styling
   * — so the user can see in-tab-strip which tab they would switch to.
   */
  onPopoverPreviewTab?: (tabId: number | null) => void
  shortcutEnabled?: boolean
}

function TabSearchShortcut({ onTrigger }: { onTrigger: () => void }) {
  useBrowserShortcut('tabs.search', onTrigger)
  return null
}

function generatePromptId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `tab-search:${crypto.randomUUID()}`
  }
  return `tab-search:${Math.random().toString(36).slice(2)}-${Date.now()}`
}

// Pinned to the right edge of the tabs bar. Click → opens a real
// macOS NSPopover hosted by the main process (see
// browser-shell/native/macos-tab-search-popover) showing open tabs,
// recently closed entries, and browser footer actions. Selection
// routes back through the supplied tab action callbacks.
//
// We resolve all favicons to data: URIs before passing to the native
// side so the NSImageView can decode them locally — http(s) URLs would
// require a network fetch from the popover, which we don't want.
export default function TabSearchButton({
  tabs,
  activeTabId,
  onAddTab,
  onRestoreRecentlyClosedEntry,
  onSelectTab,
  onPopoverPreviewTab,
  placement = 'below',
  shortcutEnabled = true,
}: TabSearchButtonProps) {
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const promptIdRef = React.useRef<string | null>(null)
  const [open, setOpen] = React.useState(false)

  const tabsRef = React.useRef(tabs)
  tabsRef.current = tabs
  const activeIdRef = React.useRef(activeTabId)
  activeIdRef.current = activeTabId
  const addTabRef = React.useRef(onAddTab)
  addTabRef.current = onAddTab
  const restoreRecentlyClosedEntryRef = React.useRef(onRestoreRecentlyClosedEntry)
  restoreRecentlyClosedEntryRef.current = onRestoreRecentlyClosedEntry
  const previewRef = React.useRef(onPopoverPreviewTab)
  previewRef.current = onPopoverPreviewTab

  // Subscribe to native preview events for the lifetime of the
  // component. Each event carries the promptId of the popover that
  // emitted it; we filter to our currently-open prompt so events
  // from a stale popover (closed mid-flight) don't bleed into a new
  // session.
  React.useEffect(() => {
    const unsubscribe = window.browserShell.onTabSearchHoverPreview((payload) => {
      if (!previewRef.current) return
      if (payload.promptId !== promptIdRef.current) return
      previewRef.current(payload.tabId)
    })
    return unsubscribe
  }, [])

  const handleClick = React.useCallback(async () => {
    if (open) return
    const node = buttonRef.current
    if (!node) return

    // Pre-resolve favicons to data: URIs so the native popover can render
    // without doing its own network I/O. Best-effort — entries without a
    // resolved icon fall back to the SF Symbol "globe" glyph in the .mm.
    await prefetchTabSearchFavicons(tabsRef.current)
    const recentlyClosedEntries = await loadTabSearchRecentlyClosedEntries()

    const rect = node.getBoundingClientRect()
    const promptId = generatePromptId()
    promptIdRef.current = promptId
    setOpen(true)
    try {
      const result = await window.browserShell.showTabSearchPopover({
        promptId,
        anchorRect: {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        },
        tabs: buildTabSearchPopoverEntries(tabsRef.current, activeIdRef.current),
        recentlyClosedEntries,
        placement,
      })
      await applyTabSearchPopoverResponse(result, {
        addTab: addTabRef.current,
        restoreRecentlyClosedEntry: restoreRecentlyClosedEntryRef.current,
        // Tab search is chrome UI. Keep keyboard/pointer ownership in the
        // chrome renderer when the native menu closes; focusing the selected
        // guest here can leave its compositor view consuming mouse movement
        // before the pointer re-enters the sidebar.
        selectTab: (tabId) => onSelectTab(tabId, { focus: 'preserve' }),
      })
    } catch (error) {
      console.error('[browser-shell] tab-search popover failed', error)
    } finally {
      promptIdRef.current = null
      setOpen(false)
      // Belt-and-suspenders: native fires a final preview(null) on
      // menuDidClose, but if that event is dropped (e.g. the renderer
      // unmounted mid-prompt) clear locally so the React tab strip
      // doesn't keep showing the last hovered tab.
      if (previewRef.current) previewRef.current(null)
    }
  }, [onSelectTab, open, placement])

  // Programmatic dismissal when the renderer unmounts mid-prompt
  // (e.g. profile switch / window close). The native side also closes
  // on focus loss, but explicit hide keeps the bookkeeping symmetric.
  React.useEffect(() => {
    return () => {
      const promptId = promptIdRef.current
      if (promptId) {
        void window.browserShell.hideTabSearchPopover({ promptId })
      }
    }
  }, [])

  return (
    <>
      {shortcutEnabled && (
        <TabSearchShortcut
          onTrigger={() => {
            void handleClick()
          }}
        />
      )}
      <Tooltip title="Search tabs" shortcutId="tabs.search">
        <button
          ref={buttonRef}
          type="button"
          aria-label="Search tabs"
          aria-expanded={open}
          className="tab-search-trigger"
          onClick={handleClick}
          style={{
            WebkitAppRegion: 'no-drag',
            // Apple-style continuous "squircle" corners on top of the
            // base border-radius — same trick the profile switcher pill
            // uses. `system-ui` resolves to ~60% smoothing on macOS, 0
            // elsewhere, so the chrome falls back gracefully on Linux.
            ['-electron-corner-smoothing' as string]: 'system-ui',
          } as React.CSSProperties}
        >
          <ChevronDown size={18} strokeWidth={2} />
        </button>
      </Tooltip>
    </>
  )
}
