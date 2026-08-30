import * as React from 'react'

import type {
  BrowserTab,
  SplitCellFocusOptions,
} from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { TabSlotLeaf } from '@renderer/features/tabs/lib/tab-slots'
import type { WebContentsHandle } from '@renderer/features/tabs/runtime/tab-manager'

export interface BrowserFallbackState {
  url: string
  loading: boolean
  loadProgress: number
  canGoBack: boolean
  canGoForward: boolean
}

export interface BrowserShellFrameSidebar {
  showToggle: boolean
  collapsed: boolean
  onToggle?: () => void
}

export type BrowserShellChromeVariant = 'browser' | 'page-popup'

export interface BrowserShellFrameContextValue {
  /** False for standalone app shells that mount content without browser chrome. */
  chromeVisible: boolean
  /** Visual/behavioral chrome profile for the visible top bar. */
  chromeVariant: BrowserShellChromeVariant
  /** True for popup windows where closing the final tab should close the host window. */
  closeWindowOnLastTab: boolean
  /** All tabs in the active window (for the address-bar split-with-tab popover). */
  tabs: BrowserTab[]
  activeTabId: number | null
  activeCellId: string | null
  /** True when there is more than one visible leaf in the active slot. */
  isSplit: boolean
  visibleTabIds: readonly number[]
  firstVisibleCellId: string | null
  lastVisibleCellId: string | null
  htmlFullscreenWebContentsId: number | null
  /** Used as fallback chrome state when a leaf has no live tab yet. */
  browserFallback: BrowserFallbackState

  getWebContentsById: (
    tabId: number | null | undefined,
  ) => WebContentsHandle | null
  /** Resolve the contentview currently responsible for page keyboard focus. */
  getContentViewElement: () => ContentViewElement | null

  /** Forward bind/unbind to the active-contentview registry. */
  bindContentView: (
    cellId: string,
    element: ContentViewElement | null,
  ) => void
  /** Focus a cell (sets active cell + tab in tab routing). */
  focusCell: (cellId: string, options?: SplitCellFocusOptions) => void
  /** Close the cell's tab; collapses the split if last sibling. */
  closeCell: (cellId: string) => void

  /** Top-bar address-bar popover preview hook. */
  onPopoverPreviewTab: (tabId: number | null) => void
  /** Switch to an existing tab from omnibox/native tab suggestions. */
  switchToTab: (tabId: number) => Promise<void>
  /** Split the active cell with an existing tab. */
  splitWithTab: (tabId: number) => Promise<void>
  /** Split the active cell with a brand-new tab. */
  splitWithNewTab: () => Promise<void>
  /** Move the active split cell left within the visible split. */
  moveSplitLeft: (tabId?: number | null) => Promise<void>
  /** Move the active split cell right within the visible split. */
  moveSplitRight: (tabId?: number | null) => Promise<void>
  /** Add a brand-new split tab to the left of the active cell. */
  addLeftSplit: (tabId?: number | null) => Promise<void>
  /** Add a brand-new split tab to the right of the active cell. */
  addRightSplit: (tabId?: number | null) => Promise<void>
  /** Separate the active tab from its split group. */
  separateSplitTab: (tabId?: number | null) => Promise<void>
  /** Open a URL in a brand-new split tab. */
  openUrlInSplit: (url: string) => Promise<number | null>
  /** Persist drag-resize results onto the matching split node so they
   *  survive re-renders, HMR, and tear-out/recombine. */
  setSplitSizes: (splitId: string, sizes: readonly number[]) => void

  sidebar: BrowserShellFrameSidebar

  /** True when the panel is closed AND we're not in the opening reserve window. */
  chatButtonAvailable: boolean
  /** True only during the opening reserve window. */
  reserveChatButtonSlot: boolean
  /** Toggle the chat panel for the active page. */
  toggleChatPanel: () => void

  /** Resolve the leaf within the active slot (used by cells/branches). */
  findLeaf: (cellId: string) => TabSlotLeaf | null
}

const BrowserShellFrameContext = React.createContext<BrowserShellFrameContextValue | null>(null)

export function BrowserShellFrameProvider({
  value,
  children,
}: {
  value: BrowserShellFrameContextValue
  children: React.ReactNode
}) {
  return (
    <BrowserShellFrameContext.Provider value={value}>
      {children}
    </BrowserShellFrameContext.Provider>
  )
}

export function useBrowserShellFrame(): BrowserShellFrameContextValue {
  const value = React.useContext(BrowserShellFrameContext)
  if (!value) {
    throw new Error(
      'useBrowserShellFrame must be used within a BrowserShellFrameProvider',
    )
  }
  return value
}
