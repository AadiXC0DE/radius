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
  SidebarStyle,
  TabsSidebarGroupTabRowItem,
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarGroupTabRowProps = {
  actions: TabsSidebarRowActions
  dragHandlers: TabsSidebarRowDragHandlers
  item: TabsSidebarGroupTabRowItem
  refs: TabsSidebarRowRefs
  state: TabsSidebarRowState
}

export function TabsSidebarGroupTabRow({
  actions,
  dragHandlers,
  item,
  refs,
  state,
}: TabsSidebarGroupTabRowProps) {
  const groupEntry = item.entry
  const groupTab = groupEntry.tab
  const groupTabTitle = getBrowserTabChromeTitle(groupTab)
  const groupSlotLeaves = groupEntry.leaves
  const groupIsSplit = groupEntry.kind === 'split'
  const groupFavicon = groupTab.favicons[0] || ''
  const splitPreviewItems = groupIsSplit
    ? buildTabHoverCardPreviewItems(
        groupSlotLeaves.map((leaf) => state.tabById.get(leaf.tabId)),
        { includeDefaultRows: true },
      )
    : undefined
  const visibleActiveState = getTabSlotVisibleActiveState(groupSlotLeaves, state)
  const groupIsActive = isTabSlotEntryVisiblyActive(groupSlotLeaves, state)
  const groupIsAgentClaimed = groupSlotLeaves.some((leaf) => state.agentClaimedTabIds.has(leaf.tabId))
  const draggingGroupVisual = state.draggingGroupVisual
  const wholeGroupIsDragging = draggingGroupVisual?.groupId === item.group.id
  const isNormalGroupDragPreview = state.normalGroupDragPreviewGroupId === item.group.id
  const groupIsVisuallyHovered = state.popoverPreviewTabId === groupTab.tabId
  const groupBackgroundIsHovered =
    state.hoveredGroupId === item.group.id ||
    item.group.tabIds.some((tabId) => state.popoverPreviewTabId === tabId)
  const groupIsTornOut = state.tornOutTabId === groupTab.tabId
  const wholeGroupIsTornOut = state.tornOutGroupId === item.group.id
  const groupIsReordering = state.reorderingTabId === groupTab.tabId
  const groupIsSwitcherHighlighted = groupSlotLeaves.some(
    (leaf) => state.tabSwitcherHighlightedTabId === leaf.tabId,
  )
  const groupIsPendingDrop = item.isPendingDrop
  const groupDragVisualOffsetY = wholeGroupIsDragging && draggingGroupVisual ? draggingGroupVisual.offsetY : 0
  const groupIsLastVisibleRow = item.groupTabIndex >= item.group.tabIds.length - 1
  const editingTitleValue =
    state.editingTabTitle?.tabId === groupTab.tabId
      ? state.editingTabTitle.value
      : null

  return (
    <li
      key={`group-tab:${item.group.id}:${groupEntry.slotId}`}
      ref={(element) => {
        refs.setSidebarRowElementRef(sidebarRenderRowKey(item), element)
        refs.setSidebarSlotElementRef(`tab-slot:${groupEntry.slotId}`, element)
      }}
      className="tabs-sidebar__group-row tabs-sidebar__group-row--tab"
      data-drag-state={wholeGroupIsDragging ? 'dragging' : groupIsReordering ? 'reordering' : undefined}
      data-group-id={item.group.id}
      data-group-last-row={groupIsLastVisibleRow ? 'true' : 'false'}
      data-group-row-index={item.groupTabIndex}
      data-hovered={!state.isTabDragInProgress && groupBackgroundIsHovered ? 'true' : 'false'}
      data-normal-group-preview={isNormalGroupDragPreview ? 'true' : undefined}
      data-pending-drop={groupIsPendingDrop ? 'true' : 'false'}
      data-reordering={groupIsReordering ? 'true' : 'false'}
      data-row-kind="group-tab"
      data-slot-kind="group-tab"
      data-torn-out={wholeGroupIsTornOut || groupIsTornOut ? 'true' : 'false'}
      onMouseEnter={() => actions.groupMouseEnter(item.group.id)}
      onMouseLeave={() => actions.groupMouseLeave(item.group.id)}
      style={{
        '--tabs-sidebar-group-drag-y': `${groupDragVisualOffsetY}px`,
      } as SidebarStyle}
    >
      {groupIsPendingDrop ? null : (
        <div
          ref={(element) => {
            if (!groupIsSplit) refs.setTabElementRef(groupTab.tabId, element)
          }}
          role="button"
          tabIndex={0}
          className="tabs-sidebar__tab"
          data-active={groupIsActive ? 'true' : 'false'}
          data-agent-claimed={groupIsAgentClaimed ? 'true' : undefined}
          data-dragging={state.draggingTabId === groupTab.tabId ? 'true' : 'false'}
          data-hovered={!state.isTabDragInProgress && groupIsVisuallyHovered ? 'true' : 'false'}
          data-in-group="true"
          data-switcher-highlighted={groupIsSwitcherHighlighted ? 'true' : undefined}
          onMouseEnter={(event) => {
            actions.tabMouseEnter(event.currentTarget, groupTab, {
              items: splitPreviewItems,
            })
          }}
          onMouseLeave={() => actions.tabMouseLeave(groupTab.tabId)}
          onClick={() => actions.selectTab(groupTab.tabId)}
          onDoubleClick={(event) => {
            if (groupIsSplit) return
            event.preventDefault()
            event.stopPropagation()
            actions.renameTab(groupTab.tabId)
          }}
          onContextMenu={(event) => actions.showTabContextMenu(event, groupTab.tabId, item.group)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return
            event.preventDefault()
            actions.selectTab(groupTab.tabId)
          }}
          onPointerDown={(event) => dragHandlers.groupTabPointerDown(event, item.group, groupEntry)}
        >
          {groupIsSplit ? (
            <TabsSidebarSplitSegments
              activeCellId={visibleActiveState.activeCellId}
              activeTabId={visibleActiveState.activeTabId}
              leaves={groupSlotLeaves}
              onCloseSplitTab={actions.closeTab}
              onCancelSplitTabTitleEdit={actions.cancelEditingTabTitle}
              onChangeSplitTabTitleEdit={actions.changeEditingTabTitle}
              onCommitSplitTabTitleEdit={actions.commitEditingTabTitle}
              onRenameSplitTab={actions.renameTab}
              onSelectSplitTab={(tabId, cellId) => actions.selectTab(tabId, { focusedCellId: cellId })}
              onShowSplitTabContextMenu={(tabId, event) => actions.showTabContextMenu(event, tabId, item.group)}
              onSplitTabElementRef={refs.setTabElementRef}
              onToggleSplitTabMuted={(tabId, muted) => actions.toggleTabMuted(tabId, muted)}
              onSplitTabPointerDown={(tabId, cellId, event) => {
                dragHandlers.groupTabPointerDown(event, item.group, groupEntry, {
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
                <SidebarFavicon src={groupFavicon} />
                <SidebarAudioIndicator
                  audible={groupTab.audible === true}
                  muted={groupTab.muted === true}
                  onToggleMuted={() => actions.toggleTabMuted(groupTab.tabId, groupTab.muted === true)}
                />
                <SidebarTerminalCommandIndicator tabId={groupTab.tabId} />
              </span>
              <span className="tabs-sidebar__title-cluster">
                {editingTitleValue !== null ? (
                  <TabTitleInlineEditor
                    ariaLabel="Tab name"
                    className="tabs-sidebar__title tabs-sidebar__title-input"
                    value={editingTitleValue}
                    onCancel={() => actions.cancelEditingTabTitle(groupTab.tabId)}
                    onChange={(value) => actions.changeEditingTabTitle(groupTab.tabId, value)}
                    onCommit={(value) => actions.commitEditingTabTitle(groupTab.tabId, value)}
                  />
                ) : (
                  <BrowserChromeTitleText
                    animateFromNewChat={shouldAnimateBrowserTabChromeTitle(groupTab)}
                    animationIdentity={getBrowserTabChromeTitleAnimationIdentity(groupTab)}
                    className="tabs-sidebar__title"
                    title={groupTabTitle}
                  />
                )}
              </span>
            </>
          )}
          {!groupIsSplit && (
            <span className="tabs-sidebar__trailing-status">
              <button
                type="button"
                className="tabs-sidebar__close"
                onPointerDown={(event) => {
                  event.stopPropagation()
                }}
                onClick={(event) => {
                  actions.closeTab(
                    resolveSidebarCloseTabId(groupSlotLeaves, state.activeCellId, state.activeTabId, groupTab.tabId),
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
      )}
    </li>
  )
}
