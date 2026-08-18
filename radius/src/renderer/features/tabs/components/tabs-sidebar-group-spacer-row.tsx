import { sidebarRenderRowKey } from '@renderer/features/tabs/lib/sidebar-layout-model'
import type {
  TabsSidebarGroupSpacerRowItem,
  TabsSidebarRowRefs,
} from '@renderer/features/tabs/components/tabs-sidebar-row-types'

type TabsSidebarGroupSpacerRowProps = {
  item: TabsSidebarGroupSpacerRowItem
  refs: TabsSidebarRowRefs
}

export function TabsSidebarGroupSpacerRow({
  item,
  refs,
}: TabsSidebarGroupSpacerRowProps) {
  return (
    <li
      key={sidebarRenderRowKey(item)}
      ref={(element) => refs.setSidebarRowElementRef(sidebarRenderRowKey(item), element)}
      aria-hidden="true"
      className="tabs-sidebar__group-spacer"
      data-row-kind="group-spacer"
    />
  )
}
