import { ChevronDown, FolderClosed, FolderOpen, SquarePen, X } from 'lucide-react'

import { SidebarGroupFaviconPreview } from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import {
  SIDEBAR_LAYOUT_METRICS,
  sidebarRenderRowKey,
} from '@renderer/features/tabs/lib/sidebar-layout-model'
import {
  resolveSidebarPendingGroupDropSuppressedGroupId,
  resolveSidebarPendingGroupDropVisualGroupId,
} from '@renderer/features/tabs/lib/sidebar-pending-group-drop'
import { isTabGroupVisiblyActive } from '@renderer/features/tabs/lib/tab-slot-active-state'
import { WorkspaceIcon } from '@renderer/features/workspaces/components/workspace-icon'
import type {
  SidebarStyle,
  TabsSidebarGroupHeaderRowItem,
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarGroupHeaderRowProps = {
  dragHandlers: TabsSidebarRowDragHandlers
  item: TabsSidebarGroupHeaderRowItem
  refs: TabsSidebarRowRefs
  state: TabsSidebarRowState
}

const SIDEBAR_GROUP_BACKGROUND_BOTTOM_PADDING_PX = SIDEBAR_LAYOUT_METRICS.groupBackgroundBottomPadding

export function TabsSidebarGroupHeaderRow({
  dragHandlers,
  item,
  refs,
  state,
  actions,
}: TabsSidebarGroupHeaderRowProps & { actions: TabsSidebarRowActions }) {
  const groupOverflowCount = item.tabs.length > 4 ? item.tabs.length - 3 : 0
  const groupPreviewTabs = item.tabs.slice(0, 4).map((entry) => entry.tab)
  const groupPreviewVariant = 'grid'
  const isEditing = state.editingTabGroupId === item.group.id && !item.group.managed
  const isDraggingGroup = state.draggingGroupVisual?.groupId === item.group.id
  const isNormalGroupDragPreview = state.normalGroupDragPreviewGroupId === item.group.id
  const isTornOutGroup = state.tornOutGroupId === item.group.id
  const groupDragVisualOffsetY =
    isDraggingGroup ? state.draggingGroupVisual?.offsetY ?? 0 : 0
  const groupIsActive = isTabGroupVisiblyActive(item.group.tabIds, state)
  const groupIsAgentClaimed = state.agentClaimedGroupIds.has(item.group.id)
  const groupIsHovered =
    state.hoveredGroupId === item.group.id ||
    item.group.tabIds.some((tabId) => state.popoverPreviewTabId === tabId)
  const groupHasSwitcherHighlight =
    state.tabSwitcherHighlightedTabId !== null &&
    item.group.tabIds.includes(state.tabSwitcherHighlightedTabId)
  const hasProjectMetadata = typeof item.group.projectId === 'string' && item.group.projectId.length > 0
  const isWorktreeProjectGroup = hasProjectMetadata && item.group.workspaceKind === 'worktree'
  const showsEmptyProjectFolderPlaceholder =
    hasProjectMetadata && !item.group.collapsed && item.group.tabIds.length === 0
  const visibleGroupTabRowCount = item.group.collapsed
    ? 0
    : showsEmptyProjectFolderPlaceholder
      ? 1
      : item.tabs.length
  const groupBackgroundHeight =
    SIDEBAR_LAYOUT_METRICS.groupedHeight +
    visibleGroupTabRowCount *
      (SIDEBAR_LAYOUT_METRICS.groupedHeight + SIDEBAR_LAYOUT_METRICS.groupedRowGap) +
    (visibleGroupTabRowCount > 0 ? SIDEBAR_GROUP_BACKGROUND_BOTTOM_PADDING_PX : 0)
  const pendingDropVisualGroupId = resolveSidebarPendingGroupDropVisualGroupId(state.pendingGroupDrop)
  const backgroundSuppressedGroupId = resolveSidebarPendingGroupDropSuppressedGroupId(state.pendingGroupDrop)
  const groupHasPendingDrop = pendingDropVisualGroupId === item.group.id
  const groupBackgroundIsSuppressed = backgroundSuppressedGroupId === item.group.id
  const isDraggingTabFromGroup =
    state.draggingTabId !== null && item.group.tabIds.includes(state.draggingTabId)
  const headerDataActive =
    !groupBackgroundIsSuppressed && !isTornOutGroup && (groupIsActive || isDraggingGroup)
      ? 'true'
      : 'false'
  const headerDataHovered =
    !groupBackgroundIsSuppressed &&
    (!state.isTabDragInProgress || isDraggingTabFromGroup) &&
    !isDraggingGroup &&
    !isTornOutGroup &&
    groupIsHovered
      ? 'true'
      : 'false'

  return (
    <li
      key={item.group.id}
      ref={(element) => {
        refs.setSidebarRowElementRef(sidebarRenderRowKey(item), element)
        refs.setSidebarSlotElementRef(`group-title:${item.group.id}`, element)
      }}
      className="tabs-sidebar__group-row tabs-sidebar__group-row--header"
      data-active={headerDataActive}
      data-agent-claimed={groupIsAgentClaimed ? 'true' : undefined}
      data-background-suppressed={groupBackgroundIsSuppressed ? 'true' : undefined}
      data-collapsed={item.group.collapsed ? 'true' : 'false'}
      data-dragging={isDraggingGroup ? 'true' : 'false'}
      data-drag-state={isDraggingGroup ? 'dragging' : undefined}
      data-group-id={item.group.id}
      data-hovered={headerDataHovered}
      data-normal-group-preview={isNormalGroupDragPreview ? 'true' : undefined}
      data-pending-drop={groupHasPendingDrop ? 'true' : 'false'}
      data-row-kind="group-header"
      data-switcher-highlighted={groupHasSwitcherHighlight ? 'true' : undefined}
      data-torn-out={isTornOutGroup ? 'true' : 'false'}
      onMouseEnter={() => actions.groupMouseEnter(item.group.id)}
      onMouseLeave={() => actions.groupMouseLeave(item.group.id)}
      style={{
        '--tabs-sidebar-group-background-height': `${groupBackgroundHeight}px`,
        '--tabs-sidebar-group-drag-y': `${groupDragVisualOffsetY}px`,
      } as SidebarStyle}
    >
      <span className="tabs-sidebar__group-background-span" aria-hidden="true" />
      <div
        className="tabs-sidebar__group-header"
        data-collapsed={item.group.collapsed ? 'true' : 'false'}
        data-project-group={hasProjectMetadata ? 'true' : 'false'}
        data-slot-kind="group-title"
        role="button"
        tabIndex={0}
        onContextMenu={(event) => actions.showGroupContextMenu(event, item.group)}
        onClick={(event) => {
          const target = event.target as HTMLElement
          if (target.closest('input, .tabs-sidebar__group-toggle, .tabs-sidebar__group-disclosure, .tabs-sidebar__group-menu')) return
          if (actions.consumeGroupHeaderClickSuppression(item.group.id)) {
            event.preventDefault()
            event.stopPropagation()
            return
          }
          actions.toggleGroupCollapsed(item.group.id)
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          const target = event.target as HTMLElement
          if (target.closest('input, .tabs-sidebar__group-toggle, .tabs-sidebar__group-disclosure, .tabs-sidebar__group-menu')) return
          event.preventDefault()
          actions.toggleGroupCollapsed(item.group.id)
        }}
        onPointerDown={(event) => dragHandlers.groupHeaderPointerDown(event, item.group)}
      >
        <button
          type="button"
          className="tabs-sidebar__group-toggle"
          onClick={(event) => {
            event.stopPropagation()
            actions.toggleGroupCollapsed(item.group.id)
          }}
          aria-label={item.group.collapsed ? 'Expand tab group' : 'Collapse tab group'}
        >
          {hasProjectMetadata ? (
            item.group.collapsed ? (
              <FolderClosed size={16} strokeWidth={1.9} />
            ) : (
              <FolderOpen size={16} strokeWidth={1.9} />
            )
          ) : item.group.collapsed ? (
            <SidebarGroupFaviconPreview
              overflowCount={groupOverflowCount}
              tabs={groupPreviewTabs}
              variant={groupPreviewVariant}
            />
          ) : (
            <ChevronDown size={17} strokeWidth={2.4} />
          )}
        </button>
        {isEditing ? (
          <input
            className="tabs-sidebar__group-input"
            defaultValue={item.group.name}
            autoFocus
            onFocus={(event) => event.currentTarget.select()}
            onBlur={(event) => actions.groupNameCommit(item.group, event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.groupNameCommit(item.group, event.currentTarget.value)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                actions.cancelGroupEditing()
              }
            }}
          />
        ) : (
          <span
            className="tabs-sidebar__group-name"
          >
            {item.group.name}
          </span>
        )}
        {isWorktreeProjectGroup ? (
          <span
            className="tabs-sidebar__group-worktree-indicator"
            aria-hidden="true"
            title="Sol-managed worktree"
          >
            <WorkspaceIcon
              size={13}
              strokeWidth={2}
              workspace={{ workspaceKind: item.group.workspaceKind }}
            />
          </span>
        ) : null}
        {hasProjectMetadata ? (
          <button
            type="button"
            className="tabs-sidebar__group-disclosure"
            onPointerDown={(event) => {
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              actions.toggleGroupCollapsed(item.group.id)
            }}
            aria-label={item.group.collapsed ? 'Expand tab group' : 'Collapse tab group'}
          >
            <ChevronDown
              className="tabs-sidebar__group-disclosure-icon"
              data-collapsed={item.group.collapsed ? 'true' : 'false'}
              size={15}
              strokeWidth={2.3}
            />
          </button>
        ) : null}
        <button
          type="button"
          className="tabs-sidebar__group-menu"
          onPointerDown={(event) => {
            event.stopPropagation()
          }}
          onClick={(event) => {
            event.stopPropagation()
            if (hasProjectMetadata) {
              void actions.addTabToGroupRight(item.group.id)
            } else {
              actions.deleteGroup(item.group)
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault()
            event.stopPropagation()
          }}
          aria-label={hasProjectMetadata ? 'New tab in project group' : 'Close tab group'}
        >
          {hasProjectMetadata ? (
            <SquarePen size={14} strokeWidth={2.1} />
          ) : (
            <X size={16} strokeWidth={2.4} />
          )}
        </button>
      </div>
    </li>
  )
}
