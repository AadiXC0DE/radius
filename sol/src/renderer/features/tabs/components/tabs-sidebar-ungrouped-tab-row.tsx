import {
  SidebarAudioIndicator,
  SidebarCloseIcon,
  SidebarFavicon,
  SidebarTerminalCommandIndicator,
} from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import { BrowserChromeTitleText } from '@renderer/features/tabs/components/browser-chrome-title-text'
import { TabTitleInlineEditor } from '@renderer/features/tabs/components/tab-title-inline-editor'
import { TabsSidebarSplitSegments } from '@renderer/features/tabs/components/tabs-sidebar-split-segments'
import {
  getBrowserTabChromeTitle,
  getBrowserTabChromeTitleAnimationIdentity,
  shouldAnimateBrowserTabChromeTitle,
} from '@renderer/features/tabs/lib/browser-tab-title'
import { buildTabHoverCardPreviewItems } from '@renderer/features/tabs/lib/tab-hover-card-preview-items'
import { sidebarRenderRowKey } from '@renderer/features/tabs/lib/sidebar-layout-model'
import { resolveSidebarCloseTabId } from '@renderer/features/tabs/lib/sidebar-tab-groups'
import {
  getTabSlotVisibleActiveState,
  isTabSlotEntryVisiblyActive,
} from '@renderer/features/tabs/lib/tab-slot-active-state'
import type {
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
  TabsSidebarUngroupedTabRowItem,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarUngroupedTabRowProps = {
  actions: TabsSidebarRowActions
  dragHandlers: TabsSidebarRowDragHandlers
  item: TabsSidebarUngroupedTabRowItem
  refs: TabsSidebarRowRefs
  state: TabsSidebarRowState
}

export function TabsSidebarUngroupedTabRow({
  actions,
  dragHandlers,
  item,
  refs,
  state,
}: TabsSidebarUngroupedTabRowProps) {
  const tab = item.entry.tab
  const tabTitle = getBrowserTabChromeTitle(tab)
  const slotLeaves = item.entry.leaves
  const isSplitGroup = item.entry.kind === 'split'
  const tabGroup = null
  const favicon = tab.favicons[0] || ''
  const splitPreviewItems = isSplitGroup
    ? buildTabHoverCardPreviewItems(
        slotLeaves.map((leaf) => state.tabById.get(leaf.tabId)),
        { includeDefaultRows: true },
      )
    : undefined
  const visibleActiveState = getTabSlotVisibleActiveState(slotLeaves, state)
  const isActive = isTabSlotEntryVisiblyActive(slotLeaves, state)
  const isAgentClaimed = slotLeaves.some((leaf) => state.agentClaimedTabIds.has(leaf.tabId))
  const isTornOut = state.tornOutTabId === tab.tabId
  const isReordering = state.reorderingTabId === tab.tabId
  const isVisuallyHovered = state.popoverPreviewTabId === tab.tabId
  const isSwitcherHighlighted = slotLeaves.some(
    (leaf) => state.tabSwitcherHighlightedTabId === leaf.tabId,
  )
  const editingTitleValue =
    state.editingTabTitle?.tabId === tab.tabId
      ? state.editingTabTitle.value
      : null

  return (
    <li
      key={tab.tabId}
      ref={(element) => {
        refs.setSidebarRowElementRef(sidebarRenderRowKey(item), element)
        refs.setSidebarItemElementRef(`slot:${item.entry.slotId}`, element)
        refs.setSidebarSlotElementRef(`tab-slot:${item.entry.slotId}`, element)
      }}
      className="tabs-sidebar__item"
      data-drag-state={isReordering ? 'reordering' : undefined}
      data-in-group={tabGroup ? 'true' : 'false'}
      data-reordering={isReordering ? 'true' : 'false'}
      data-row-kind="ungrouped-tab"
      data-slot-kind="ungrouped-tab"
      data-torn-out={isTornOut ? 'true' : 'false'}
    >
      <div
        ref={(element) => {
          if (!isSplitGroup) refs.setTabElementRef(tab.tabId, element)
        }}
        role="button"
        tabIndex={0}
        className="tabs-sidebar__tab"
        data-active={isActive ? 'true' : 'false'}
        data-agent-claimed={isAgentClaimed ? 'true' : undefined}
        data-dragging={state.draggingTabId === tab.tabId ? 'true' : 'false'}
        data-hovered={!state.isTabDragInProgress && isVisuallyHovered ? 'true' : 'false'}
        data-in-group={tabGroup ? 'true' : 'false'}
        data-switcher-highlighted={isSwitcherHighlighted ? 'true' : undefined}
        onMouseEnter={(event) => {
          actions.tabMouseEnter(event.currentTarget, tab, {
            items: splitPreviewItems,
          })
        }}
        onMouseLeave={() => actions.tabMouseLeave(tab.tabId)}
        onClick={() => actions.selectTab(tab.tabId)}
        onDoubleClick={(event) => {
          if (isSplitGroup) return
          event.preventDefault()
          event.stopPropagation()
          actions.renameTab(tab.tabId)
        }}
        onContextMenu={(event) => actions.showTabContextMenu(event, tab.tabId, tabGroup)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          actions.selectTab(tab.tabId)
        }}
        onPointerDown={(event) => dragHandlers.ungroupedTabPointerDown(event, item.entry)}
      >
        {isSplitGroup ? (
          <TabsSidebarSplitSegments
            activeCellId={visibleActiveState.activeCellId}
            activeTabId={visibleActiveState.activeTabId}
            leaves={slotLeaves}
            onCloseSplitTab={actions.closeTab}
            onCancelSplitTabTitleEdit={actions.cancelEditingTabTitle}
            onChangeSplitTabTitleEdit={actions.changeEditingTabTitle}
            onCommitSplitTabTitleEdit={actions.commitEditingTabTitle}
            onRenameSplitTab={actions.renameTab}
            onSelectSplitTab={(tabId, cellId) => actions.selectTab(tabId, { focusedCellId: cellId })}
            onShowSplitTabContextMenu={(tabId, event) => actions.showTabContextMenu(event, tabId, tabGroup)}
            onSplitTabElementRef={refs.setTabElementRef}
            onToggleSplitTabMuted={(tabId, muted) => actions.toggleTabMuted(tabId, muted)}
            onSplitTabPointerDown={(tabId, cellId, event) => {
              dragHandlers.ungroupedTabPointerDown(event, item.entry, {
                draggedTabIds: [tabId],
                dragTabId: tabId,
                selectTab: {
                  tabId,
                  options: { focusedCellId: cellId },
                },
              })
            }}
            tabById={state.tabById}
            editingTabTitle={state.editingTabTitle}
          />
        ) : (
          <>
            <span className="tabs-sidebar__favicon-cluster">
              <SidebarFavicon src={favicon} />
              <SidebarAudioIndicator
                audible={tab.audible === true}
                muted={tab.muted === true}
                onToggleMuted={() => actions.toggleTabMuted(tab.tabId, tab.muted === true)}
              />
              <SidebarTerminalCommandIndicator tabId={tab.tabId} />
            </span>
            <span className="tabs-sidebar__title-cluster">
              {editingTitleValue !== null ? (
                <TabTitleInlineEditor
                  ariaLabel="Tab name"
                  className="tabs-sidebar__title tabs-sidebar__title-input"
                  value={editingTitleValue}
                  onCancel={() => actions.cancelEditingTabTitle(tab.tabId)}
                  onChange={(value) => actions.changeEditingTabTitle(tab.tabId, value)}
                  onCommit={(value) => actions.commitEditingTabTitle(tab.tabId, value)}
                />
              ) : (
                <BrowserChromeTitleText
                  animateFromNewChat={shouldAnimateBrowserTabChromeTitle(tab)}
                  animationIdentity={getBrowserTabChromeTitleAnimationIdentity(tab)}
                  className="tabs-sidebar__title"
                  title={tabTitle}
                />
              )}
            </span>
          </>
        )}
        {!isSplitGroup && (
          <span className="tabs-sidebar__trailing-status">
            <button
              type="button"
              className="tabs-sidebar__close"
              onPointerDown={(event) => {
                event.stopPropagation()
              }}
              onClick={(event) => {
                actions.closeTab(
                  resolveSidebarCloseTabId(slotLeaves, state.activeCellId, state.activeTabId, tab.tabId),
                  event,
                )
              }}
              aria-label="Close tab"
            >
              <SidebarCloseIcon />
            </button>
          </span>
        )}
      </div>
    </li>
  )
}
