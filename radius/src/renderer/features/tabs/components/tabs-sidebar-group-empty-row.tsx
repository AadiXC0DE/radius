import { sidebarRenderRowKey } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type {
  TabsSidebarGroupEmptyRowItem,
  TabsSidebarRowRefs,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarGroupEmptyRowProps = {
  item: TabsSidebarGroupEmptyRowItem
  refs: TabsSidebarRowRefs
}

export function TabsSidebarGroupEmptyRow({
  item,
  refs,
}: TabsSidebarGroupEmptyRowProps) {
  return (
    <li
      key={sidebarRenderRowKey(item)}
      ref={(element) => refs.setSidebarRowElementRef(sidebarRenderRowKey(item), element)}
      className="tabs-sidebar__group-row tabs-sidebar__group-row--empty"
      data-group-id={item.group.id}
      data-row-kind="group-empty"
    >
      <span className="tabs-sidebar__group-empty-label">No chats</span>
    </li>
  )
}
