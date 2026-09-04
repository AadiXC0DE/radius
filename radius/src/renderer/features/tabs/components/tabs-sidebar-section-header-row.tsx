import { ChevronRight, MoreHorizontal, Plus } from 'lucide-react'
import {
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from 'react'

import Tooltip from '@renderer/components/native-tooltip'
import type { SidebarGroupSectionModel } from '@renderer/features/tabs/lib/sidebar-sections'

type TabsSidebarSectionHeaderRowProps = {
  active: boolean
  rowRef?: Ref<HTMLLIElement>
  section: SidebarGroupSectionModel
  onCreateWorktree: (section: SidebarGroupSectionModel) => void
  onShowMenu: (event: ReactMouseEvent<HTMLElement>, section: SidebarGroupSectionModel) => void
  onToggleCollapsed: (sectionId: SidebarGroupSectionModel['id']) => void
}

export function TabsSidebarSectionHeaderRow({
  active,
  rowRef,
  section,
  onCreateWorktree,
  onShowMenu,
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
      <div className="tabs-sidebar__section-header">
        <button
          type="button"
          className="tabs-sidebar__section-header-toggle"
          aria-expanded={!section.collapsed}
          onClick={() => onToggleCollapsed(section.id)}
        >
          <span className="tabs-sidebar__section-header-chevron" aria-hidden="true">
            <ChevronRight size={15} strokeWidth={2.4} />
          </span>
          <span className="tabs-sidebar__section-header-title">{section.title}</span>
        </button>
        <button
          type="button"
          className="tabs-sidebar__section-header-menu"
          aria-haspopup="menu"
          aria-label={`${section.title} section options`}
          onPointerDown={(event) => {
            event.stopPropagation()
          }}
          onClick={(event) => {
            event.stopPropagation()
            onShowMenu(event, section)
          }}
        >
          <MoreHorizontal size={15} strokeWidth={2.3} />
        </button>
        <Tooltip
          title="New worktree"
          shortcutId="worktrees.new"
        >
          <button
            type="button"
            className="tabs-sidebar__section-header-add"
            aria-label={`New worktree in ${section.title}`}
            onPointerDown={(event) => {
              event.stopPropagation()
            }}
            onClick={(event) => {
              event.stopPropagation()
              onCreateWorktree(section)
            }}
          >
            <Plus size={15} strokeWidth={2.3} />
          </button>
        </Tooltip>
      </div>
    </li>
  )
}
