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
  onFocusSplitCell?: (cellId: string) => void
  tabById: ReadonlyMap<number, BrowserTab>
}

export function TabsSidebarSplitSegments({
  activeCellId,
  activeTabId,
  interactive = true,
  leaves,
  onCloseSplitTab,
  onCloseSplitTabPointerDown,
  onFocusSplitCell,
  tabById,
}: TabsSidebarSplitSegmentsProps) {
  return (
    <div className="tabs-sidebar__split-group">
      {leaves.map((leaf) => {
        const childTab = tabById.get(leaf.tabId)
        const childTitle = getBrowserTabChromeTitle(childTab)
        const childFavicon = childTab?.favicons[0] || ''
        const childActive = isTabSlotLeafActive(leaf, { activeCellId, activeTabId })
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
                  onClick={(event) => {
                    event.stopPropagation()
                    onFocusSplitCell?.(leaf.id)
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
                  <SidebarAudioIndicator audible={childTab?.audible === true} />
                </button>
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
                  <SidebarAudioIndicator audible={childTab?.audible === true} />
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
