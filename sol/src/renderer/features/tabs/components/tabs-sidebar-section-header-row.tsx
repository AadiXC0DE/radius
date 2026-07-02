import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react'
import type { Ref } from 'react'

import type { SidebarSectionModel } from '@renderer/features/tabs/lib/sidebar-sections'

type TabsSidebarSectionHeaderRowProps = {
  active: boolean
  rowRef?: Ref<HTMLLIElement>
  section: SidebarSectionModel
  onToggleCollapsed: (sectionId: SidebarSectionModel['id']) => void
}

export function TabsSidebarSectionHeaderRow({
  active,
  rowRef,
  section,
  onToggleCollapsed,
}: TabsSidebarSectionHeaderRowProps) {
  if (!section.titleVisible || !section.title) return null

  return (
    <li
      ref={rowRef}
      className="tabs-sidebar__section-header-row"
      data-active={active ? 'true' : 'false'}
      data-collapsed={section.collapsed ? 'true' : 'false'}
      data-section-id={section.id}
    >
      <button
        type="button"
        className="tabs-sidebar__section-header"
        aria-expanded={!section.collapsed}
        onClick={() => onToggleCollapsed(section.id)}
      >
        <span className="tabs-sidebar__section-header-chevron" aria-hidden="true">
          <ChevronRight size={15} strokeWidth={2.4} />
        </span>
        <span className="tabs-sidebar__section-header-title">{section.title}</span>
        <span className="tabs-sidebar__section-header-menu" aria-hidden="true">
          <MoreHorizontal size={15} strokeWidth={2.3} />
        </span>
        <span className="tabs-sidebar__section-header-add" aria-hidden="true">
          <Plus size={15} strokeWidth={2.3} />
        </span>
      </button>
    </li>
  )
}
