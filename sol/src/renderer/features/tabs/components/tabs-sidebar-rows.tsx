import { memo } from 'react'

import { TabsSidebarGroupEmptyRow } from '@renderer/features/tabs/components/tabs-sidebar-group-empty-row'
import { TabsSidebarGroupHeaderRow } from '@renderer/features/tabs/components/tabs-sidebar-group-header-row'
import { TabsSidebarGroupSpacerRow } from '@renderer/features/tabs/components/tabs-sidebar-group-spacer-row'
import { TabsSidebarGroupTabRow } from '@renderer/features/tabs/components/tabs-sidebar-group-tab-row'
import { TabsSidebarPhantomSlot } from '@renderer/features/tabs/components/tabs-sidebar-phantom-slot'
import { TabsSidebarUngroupedTabRow } from '@renderer/features/tabs/components/tabs-sidebar-ungrouped-tab-row'
import type { SidebarHoverInsertionState } from '@renderer/features/tabs/lib/sidebar-hover-insertion'
import type { SidebarLayoutSnapshot } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'
import type {
  TabsSidebarRowActions,
  TabsSidebarRowDragHandlers,
  TabsSidebarRowRefs,
  TabsSidebarRowState,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarRowsProps = {
  actions: TabsSidebarRowActions
  dragHandlers: TabsSidebarRowDragHandlers
  hoverInsertionState: SidebarHoverInsertionState | null
  hoverPhantomSlotHeight: number
  refs: TabsSidebarRowRefs
  renderRows: SidebarLayoutSnapshot<TabSlotEntry>['rows']
  state: TabsSidebarRowState
}

function TabsSidebarRowsComponent({
  actions,
  dragHandlers,
  hoverInsertionState,
  hoverPhantomSlotHeight,
  refs,
  renderRows,
  state,
}: TabsSidebarRowsProps) {
  return (
    <>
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
              key={item.renderKey}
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
            key={item.renderKey}
            actions={actions}
            dragHandlers={dragHandlers}
            item={item}
            refs={refs}
            state={state}
          />
        )
      })}
    </>
  )
}

export const TabsSidebarRows = memo(TabsSidebarRowsComponent)
