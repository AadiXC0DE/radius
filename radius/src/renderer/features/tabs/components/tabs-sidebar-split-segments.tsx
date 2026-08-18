import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'

import {
  SidebarAudioIndicator,
  SidebarCloseIcon,
  SidebarFavicon,
  SidebarTerminalCommandIndicator,
} from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import { BrowserChromeTitleText } from '@renderer/features/tabs/components/browser-chrome-title-text'
import { TabTitleInlineEditor } from '@renderer/features/tabs/components/tab-title-inline-editor'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  getBrowserTabChromeDiffStats,
  getBrowserTabChromeTitle,
  getBrowserTabChromeTitleAnimationIdentity,
  shouldAnimateBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import { isTabSlotLeafActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type { TabsSidebarEditingTabTitle } from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarSplitSegmentsProps = {
  activeCellId: string | null
  activeTabId: number | null
  /**
   * Leaf tab ids carried by the active drag. Segments whose leaf is being
   * dragged hide (the drag ghost owns their visual) while residual segments
   * stay visible at origin during a partial-leaf drag.
   */
  draggedLeafTabIds?: ReadonlySet<number> | null
  editingTabTitle?: TabsSidebarEditingTabTitle | null
  interactive?: boolean
  leaves: TabSlotEntry['leaves']
  onCancelSplitTabTitleEdit?: (tabId: number) => void
  onChangeSplitTabTitleEdit?: (tabId: number, value: string) => void
  onCloseSplitTab?: (tabId: number, event: ReactMouseEvent<HTMLButtonElement>) => void
  onCloseSplitTabPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onCommitSplitTabTitleEdit?: (tabId: number, value: string) => void
  onRenameSplitTab?: (tabId: number) => void
  onSelectSplitTab?: (tabId: number, cellId: string) => void
  onShowSplitTabContextMenu?: (tabId: number, event: ReactMouseEvent<HTMLElement>) => void
  onSplitTabElementRef?: (tabId: number, element: HTMLElement | null) => void
  onToggleSplitTabMuted?: (tabId: number, muted: boolean) => void
  onSplitTabPointerDown?: (
    tabId: number,
    cellId: string,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void
  showTerminalCommandIndicator?: boolean
  tabById: ReadonlyMap<number, BrowserTab>
}

export function TabsSidebarSplitSegments({
  activeCellId,
  activeTabId,
  draggedLeafTabIds,
  editingTabTitle,
  interactive = true,
  leaves,
  onCancelSplitTabTitleEdit,
  onChangeSplitTabTitleEdit,
  onCloseSplitTab,
  onCloseSplitTabPointerDown,
  onCommitSplitTabTitleEdit,
  onRenameSplitTab,
  onSelectSplitTab,
  onShowSplitTabContextMenu,
  onSplitTabElementRef,
  onToggleSplitTabMuted,
  onSplitTabPointerDown,
  showTerminalCommandIndicator = true,
  tabById,
}: TabsSidebarSplitSegmentsProps) {
  return (
    <div className="tabs-sidebar__split-group">
      {leaves.map((leaf) => {
        const childTab = tabById.get(leaf.tabId)
        const childTitle = getBrowserTabChromeTitle(childTab)
        const childFavicon = childTab?.favicons[0] || ''
        const childActive = isTabSlotLeafActive(leaf, { activeCellId, activeTabId })
        const editingTitleValue =
          editingTabTitle?.tabId === leaf.tabId
            ? editingTabTitle.value
            : null
        const selectLeaf = () => onSelectSplitTab?.(leaf.tabId, leaf.id)
        const childFaviconNode = <SidebarFavicon src={childFavicon} variant="split" />
        const terminalCommandIndicator = showTerminalCommandIndicator ? (
          <SidebarTerminalCommandIndicator
            tabId={leaf.tabId}
            className="tabs-sidebar__audio-indicator tab-terminal-command-indicator--after-favicon"
          />
        ) : null
        return (
          <div
            key={leaf.id}
            ref={(element) => onSplitTabElementRef?.(leaf.tabId, element)}
            className="tabs-sidebar__split-segment"
            data-active={childActive ? 'true' : 'false'}
            data-dragging={draggedLeafTabIds?.has(leaf.tabId) ? 'true' : undefined}
            onContextMenu={(event) => onShowSplitTabContextMenu?.(leaf.tabId, event)}
          >
            {interactive ? (
              <>
                <span className="tabs-sidebar__split-favicon-stack">
                  {editingTitleValue !== null ? (
                    childFaviconNode
                  ) : (
                    <button
                      type="button"
                      className="tabs-sidebar__split-favicon-button"
                      tabIndex={-1}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return
                        event.stopPropagation()
                        if (onSplitTabPointerDown) {
                          onSplitTabPointerDown(leaf.tabId, leaf.id, event)
                          return
                        }
                        selectLeaf()
                      }}
                      onClick={(event) => {
                        event.stopPropagation()
                      }}
                      onDoubleClick={(event) => {
                        event.preventDefault()
                        event.stopPropagation()
                        onRenameSplitTab?.(leaf.tabId)
                      }}
                      aria-label={`Focus split tab ${childTitle}`}
                    >
                      {childFaviconNode}
                    </button>
                  )}
                  {terminalCommandIndicator}
                </span>
                {editingTitleValue !== null ? (
                  <div
                    className="tabs-sidebar__split-focus tabs-sidebar__split-focus--editing"
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <TabTitleInlineEditor
                      ariaLabel="Tab name"
                      className="tabs-sidebar__split-title tabs-sidebar__title-input"
                      value={editingTitleValue}
                      onCancel={() => onCancelSplitTabTitleEdit?.(leaf.tabId)}
                      onChange={(value) => onChangeSplitTabTitleEdit?.(leaf.tabId, value)}
                      onCommit={(value) => onCommitSplitTabTitleEdit?.(leaf.tabId, value)}
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    className="tabs-sidebar__split-focus"
                    onPointerDown={(event) => {
                      if (event.button !== 0) return
                      event.stopPropagation()
                      if (onSplitTabPointerDown) {
                        onSplitTabPointerDown(leaf.tabId, leaf.id, event)
                        return
                      }
                      selectLeaf()
                    }}
                    onClick={(event) => {
                      event.stopPropagation()
                    }}
                    onDoubleClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      onRenameSplitTab?.(leaf.tabId)
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' && event.key !== ' ') return
                      event.preventDefault()
                      event.stopPropagation()
                      selectLeaf()
                    }}
                    aria-label={`Focus split tab ${childTitle}`}
                  >
                    <BrowserChromeTitleText
                      animateFromNewChat={shouldAnimateBrowserTabChromeTitle(childTab)}
                      animationIdentity={getBrowserTabChromeTitleAnimationIdentity(childTab)}
                      className="tabs-sidebar__split-title"
                      diffStats={getBrowserTabChromeDiffStats(childTab)}
                      title={childTitle}
                    />
                  </button>
                )}
                <SidebarAudioIndicator
                  audible={childTab?.audible === true}
                  muted={childTab?.muted === true}
                  onToggleMuted={onToggleSplitTabMuted
                    ? () => onToggleSplitTabMuted(leaf.tabId, childTab?.muted === true)
                    : undefined}
                />
                <button
                  type="button"
                  className="tabs-sidebar__split-close"
                  onPointerDown={(event) => {
                    event.stopPropagation()
                    onCloseSplitTabPointerDown?.(event)
                  }}
                  onClick={(event) => onCloseSplitTab?.(leaf.tabId, event)}
                  aria-label={`Close split tab ${childTitle}`}
                >
                  <SidebarCloseIcon />
                </button>
              </>
            ) : (
              <>
                <span className="tabs-sidebar__split-favicon-stack">
                  {childFaviconNode}
                  {terminalCommandIndicator}
                </span>
                <span className="tabs-sidebar__split-focus">
                  <BrowserChromeTitleText
                    animateFromNewChat={shouldAnimateBrowserTabChromeTitle(childTab)}
                    animationIdentity={getBrowserTabChromeTitleAnimationIdentity(childTab)}
                    className="tabs-sidebar__split-title"
                    diffStats={getBrowserTabChromeDiffStats(childTab)}
                    title={childTitle}
                  />
                  <SidebarAudioIndicator
                    audible={childTab?.audible === true}
                    muted={childTab?.muted === true}
                  />
                </span>
                <span className="tabs-sidebar__split-close">
                  <SidebarCloseIcon />
                </span>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
