import {
  memo,
  type MouseEvent as ReactMouseEvent,
} from 'react'

import { TabsSidebarGroupEmptyRow } from '@renderer/features/tabs/components/tabs-sidebar-group-empty-row'
import { TabsSidebarGroupHeaderRow } from '@renderer/features/tabs/components/tabs-sidebar-group-header-row'
import { TabsSidebarGroupSpacerRow } from '@renderer/features/tabs/components/tabs-sidebar-group-spacer-row'
import { TabsSidebarGroupTabRow } from '@renderer/features/tabs/components/tabs-sidebar-group-tab-row'
import { TabsSidebarPhantomSlot } from '@renderer/features/tabs/components/tabs-sidebar-phantom-slot'
import { TabsSidebarSectionHeaderRow } from '@renderer/features/tabs/components/tabs-sidebar-section-header-row'
import { TabsSidebarUngroupedTabRow } from '@renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row'
import type { SidebarHoverInsertionState } from '@renderer/features/tabs/lib/sidebar-hover-insertion'
import type { SidebarLayoutSnapshot } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type {
  SidebarGroupSectionModel,
  SidebarSectionId,
} from '@renderer/features/tabs/lib/sidebar-sections'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type {
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarRowsProps = {
  actions: TabsSidebarRowActions
  creatingWorktreeRootPath?: string | null
  dragHandlers: TabsSidebarRowDragHandlers
  hoverInsertionState: SidebarHoverInsertionState | null
  hoverPhantomSlotHeight: number
  refs: TabsSidebarRowRefs
  renderRows: SidebarLayoutSnapshot<TabSlotEntry>['rows']
  virtualSpacers?: {
    after: number
    before: number
  } | null
  onCreateWorktreeInSection?: (section: SidebarGroupSectionModel) => void
  onShowSectionMenu?: (event: ReactMouseEvent<HTMLElement>, section: SidebarGroupSectionModel) => void
  onToggleSectionCollapsed?: (sectionId: SidebarSectionId) => void
  state: TabsSidebarRowState
}

function TabsSidebarRowsComponent({
  actions,
  creatingWorktreeRootPath,
  dragHandlers,
  hoverInsertionState,
  hoverPhantomSlotHeight,
  refs,
  renderRows,
  virtualSpacers,
  onCreateWorktreeInSection,
  onShowSectionMenu,
  onToggleSectionCollapsed,
  state,
}: TabsSidebarRowsProps) {
  return (
    <>
      {virtualSpacers && virtualSpacers.before > 0.5 ? (
        <li
          aria-hidden="true"
          className="tabs-sidebar__virtual-spacer"
          style={{ height: `${virtualSpacers.before}px` }}
        />
      ) : null}
      {renderRows.map((item) => {
        if (item.kind === 'phantom') {
          if (!hoverInsertionState) return null
          return (
            <TabsSidebarPhantomSlot
              key="tearout-hover-phantom"
              ghostRef={refs.phantomGhostRef}
              hoverInsertionState={hoverInsertionState}
              slotHeight={hoverPhantomSlotHeight}
              slotRef={refs.phantomSlotRef}
            />
          )
        }
        if (item.kind === 'group-spacer') {
          return <TabsSidebarGroupSpacerRow key={item.renderKey} item={item} refs={refs} />
        }
        if (item.kind === 'section-header') {
          return (
            <TabsSidebarSectionHeaderRow
              key={item.renderKey}
              active={
                state.activeTabId !== null &&
                item.section.tabIds.includes(state.activeTabId)
              }
              rowRef={(element) => {
                refs.setSidebarRowElementRef(item.renderKey, element)
              }}
              creatingWorktree={creatingWorktreeRootPath === item.section.rootPath}
              section={item.section}
              onCreateWorktree={onCreateWorktreeInSection ?? (() => {})}
              onShowMenu={onShowSectionMenu ?? (() => {})}
              onToggleCollapsed={onToggleSectionCollapsed ?? (() => {})}
            />
          )
        }
        if (item.kind === 'group-header') {
          return (
            <TabsSidebarGroupHeaderRow
              key={item.group.id}
              actions={actions}
              dragHandlers={dragHandlers}
              item={item}
              refs={refs}
              state={state}
            />
          )
        }
        if (item.kind === 'group-empty') {
          return <TabsSidebarGroupEmptyRow key={item.renderKey} item={item} refs={refs} />
        }
        if (item.kind === 'group-tab') {
          return (
            <TabsSidebarGroupTabRow
              // Sidebar DOM identity follows the displayed tab, not the
              // content slot. The runtime deliberately transfers a closed
              // active singleton's slot/cell ids to its successor to keep the
              // native content view mounted. Reusing that slot-derived React
              // key here would also reuse imperative presentation state from
              // the closed row (for example `hidden`) on the surviving tab.
              key={item.motionKey}
              actions={actions}
              dragHandlers={dragHandlers}
              item={item}
              refs={refs}
              state={state}
            />
          )
        }
        return (
          <TabsSidebarUngroupedTabRow
            key={item.motionKey}
            actions={actions}
            dragHandlers={dragHandlers}
            item={item}
            refs={refs}
            state={state}
          />
        )
      })}
      {virtualSpacers && virtualSpacers.after > 0.5 ? (
        <li
          aria-hidden="true"
          className="tabs-sidebar__virtual-spacer"
          style={{ height: `${virtualSpacers.after}px` }}
        />
      ) : null}
    </>
  )
}

export const TabsSidebarRows = memo(TabsSidebarRowsComponent)
