import type {
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'

import {
  SidebarAudioIndicator,
  SidebarCloseIcon,
  SidebarFavicon,
} from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import { BrowserChromeTitleText } from '@renderer/features/tabs/components/browser-chrome-title-text'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  getBrowserTabChromeTitle,
  getBrowserTabChromeTitleAnimationIdentity,
  shouldAnimateBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import { isTabSlotLeafActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'

type TabsSidebarSplitSegmentsProps = {
  activeCellId: string | null
  activeTabId: number | null
  interactive?: boolean
  leaves: TabSlotEntry['leaves']
  onCloseSplitTab?: (tabId: number, event: ReactMouseEvent<HTMLButtonElement>) => void
  onCloseSplitTabPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onSelectSplitTab?: (tabId: number, cellId: string) => void
  onToggleSplitTabMuted?: (tabId: number, muted: boolean) => void
  onSplitTabPointerDown?: (
    tabId: number,
    cellId: string,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void
  tabById: ReadonlyMap<number, BrowserTab>
}

export function TabsSidebarSplitSegments({
  activeCellId,
  activeTabId,
  interactive = true,
  leaves,
  onCloseSplitTab,
  onCloseSplitTabPointerDown,
  onSelectSplitTab,
  onToggleSplitTabMuted,
  onSplitTabPointerDown,
  tabById,
}: TabsSidebarSplitSegmentsProps) {
  return (
    <div className="tabs-sidebar__split-group">
      {leaves.map((leaf) => {
        const childTab = tabById.get(leaf.tabId)
        const childTitle = getBrowserTabChromeTitle(childTab)
        const childFavicon = childTab?.favicons[0] || ''
        const childActive = isTabSlotLeafActive(leaf, { activeCellId, activeTabId })
        const selectLeaf = () => onSelectSplitTab?.(leaf.tabId, leaf.id)
        return (
          <div
            key={leaf.id}
            className="tabs-sidebar__split-segment"
            data-active={childActive ? 'true' : 'false'}
          >
            {interactive ? (
              <>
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
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return
                    event.preventDefault()
                    event.stopPropagation()
                    selectLeaf()
                  }}
                  aria-label={`Focus split tab ${childTitle}`}
                >
                  <SidebarFavicon src={childFavicon} variant="split" />
                  <BrowserChromeTitleText
                    animateFromNewChat={shouldAnimateBrowserTabChromeTitle(childTab)}
                    animationIdentity={getBrowserTabChromeTitleAnimationIdentity(childTab)}
                    className="tabs-sidebar__split-title"
                    title={childTitle}
                  />
                </button>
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
                <span className="tabs-sidebar__split-focus">
                  <SidebarFavicon src={childFavicon} variant="split" />
                  <BrowserChromeTitleText
                    animateFromNewChat={shouldAnimateBrowserTabChromeTitle(childTab)}
                    animationIdentity={getBrowserTabChromeTitleAnimationIdentity(childTab)}
                    className="tabs-sidebar__split-title"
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
