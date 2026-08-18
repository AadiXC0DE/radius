import type { CSSProperties, Ref } from 'react'

import {
  SidebarAudioIndicator,
  SidebarCloseIcon,
  SidebarFavicon,
  SidebarTerminalCommandIndicator,
} from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import { BrowserChromeTitleText } from '@renderer/features/tabs/components/browser-chrome-title-text'
import { TabsSidebarSplitSegments } from '@renderer/features/tabs/components/tabs-sidebar-split-segments'
import { TabsSidebarTabChromeLayout } from '@renderer/features/tabs/components/tabs-sidebar-tab-chrome-layout'
import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import {
  getBrowserTabChromeDiffStats,
  getBrowserTabChromeTitle,
  getBrowserTabChromeTitleAnimationIdentity,
  shouldAnimateBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import type { SidebarTabPreviewShape } from '@renderer/features/tabs/lib/sidebar-drag-model'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import { isTabSlotEntryActive } from '@renderer/features/tabs/lib/tab-slot-active-state'

type SidebarStyle = CSSProperties & Record<`--${string}`, string | number | undefined>

export type SidebarRendererDragGhost = {
  entry: TabSlotEntry
  grabOffsetY: number
  height: number
  left: number
  shape: SidebarTabPreviewShape
  tabId: number
  top: number
  width: number
}

type TabsSidebarDragGhostProps = {
  activeCellId: string | null
  dragGhostElementRef?: Ref<HTMLDivElement>
  activeTabId: number | null
  dragGhost: SidebarRendererDragGhost | null
  tabById: ReadonlyMap<number, BrowserTab>
}

export function TabsSidebarDragGhost({
  activeCellId,
  activeTabId,
  dragGhostElementRef,
  dragGhost,
  tabById,
}: TabsSidebarDragGhostProps) {
  if (!dragGhost) return null

  const ghostEntry = dragGhost.entry
  const ghostTab = ghostEntry.tab
  const ghostTitle = getBrowserTabChromeTitle(ghostTab)
  const ghostLeaves = ghostEntry.leaves
  const ghostIsPinned = dragGhost.shape === 'pinned'
  const ghostIsSplit = ghostEntry.kind === 'split' && !ghostIsPinned
  const ghostFavicon = ghostTab.favicons[0] || ''
  const ghostIsActive = isTabSlotEntryActive(ghostLeaves, { activeCellId, activeTabId })

  return (
    <div
      ref={dragGhostElementRef}
      className="tabs-sidebar__drag-ghost"
      data-shape={dragGhost.shape}
      data-tab-id={dragGhost.tabId}
      aria-hidden="true"
      style={{
        '--tabs-sidebar-drag-x': `${dragGhost.left}px`,
        '--tabs-sidebar-drag-y': `${dragGhost.top}px`,
        '--tabs-sidebar-drag-width': `${dragGhost.width}px`,
        '--tabs-sidebar-drag-height': `${dragGhost.height}px`,
      } as SidebarStyle}
    >
      <div
        className="tabs-sidebar__tab"
        data-active={ghostIsActive ? 'true' : 'false'}
        data-drag-preview="true"
        data-hovered="false"
        data-in-group={dragGhost.shape === 'grouped' && !ghostIsPinned ? 'true' : 'false'}
      >
        {ghostIsPinned ? (
          <SidebarFavicon src={ghostFavicon} />
        ) : ghostIsSplit ? (
          <TabsSidebarSplitSegments
            activeCellId={activeCellId}
            activeTabId={activeTabId}
            interactive={false}
            leaves={ghostLeaves}
            showTerminalCommandIndicator={false}
            tabById={tabById}
          />
        ) : (
          <TabsSidebarTabChromeLayout
            leading={(
              <>
                <SidebarFavicon src={ghostFavicon} />
                <SidebarAudioIndicator
                  audible={ghostTab.audible === true}
                  muted={ghostTab.muted === true}
                />
                <SidebarTerminalCommandIndicator tabId={ghostTab.tabId} />
              </>
            )}
            title={(
              <BrowserChromeTitleText
                animateFromNewChat={shouldAnimateBrowserTabChromeTitle(ghostTab)}
                animationIdentity={getBrowserTabChromeTitleAnimationIdentity(ghostTab)}
                className="tabs-sidebar__title"
                diffStats={getBrowserTabChromeDiffStats(ghostTab)}
                title={ghostTitle}
              />
            )}
            trailing={(
              <span className="tabs-sidebar__close">
                <SidebarCloseIcon />
              </span>
            )}
          />
        )}
      </div>
    </div>
  )
}
