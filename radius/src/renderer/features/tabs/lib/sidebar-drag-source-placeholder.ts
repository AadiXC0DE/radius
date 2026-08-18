import type { BrowserTab } from '@renderer/features/tabs/hooks/use-contentview-runtime'
import type { SidebarSourceGroupPlaceholder } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type { TabGroup } from '@renderer/features/tabs/groups/tab-groups'
import type { TabSlotEntry } from '@renderer/features/tabs/lib/sidebar-tab-slot-entries'

export function buildSidebarDragSourceGroupPlaceholder({
  group,
  tab,
  tabs,
  leaves,
}: {
  group: TabGroup
  tab: BrowserTab
  tabs: readonly BrowserTab[]
  leaves: TabSlotEntry['leaves']
}): SidebarSourceGroupPlaceholder {
  const draggedTabIds = leaves.map((leaf) => leaf.tabId)
  const draggedTabIdSet = new Set(draggedTabIds)
  const tabIndex = tabs.findIndex((candidate) => candidate.tabId === tab.tabId)
  let tabsBeforeDraggedSlot = 0
  for (let index = 0; index < Math.max(0, tabIndex); index++) {
    const candidate = tabs[index]
    if (candidate && !draggedTabIdSet.has(candidate.tabId)) {
      tabsBeforeDraggedSlot += 1
    }
  }

  return {
    draggedTabIds,
    group,
    tabOrderIndex: Math.max(0, tabsBeforeDraggedSlot),
  }
}
