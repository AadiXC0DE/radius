import type { CSSProperties, Ref } from 'react'

import { SidebarFavicon } from '@renderer/features/tabs/components/tabs-sidebar-primitives'
import type { SidebarHoverInsertionState } from '@renderer/features/tabs/lib/sidebar-hover-insertion'

type SidebarStyle = CSSProperties & Record<`--${string}`, string | number | undefined>

type TabsSidebarPhantomSlotProps = {
  ghostRef: Ref<HTMLDivElement>
  hoverInsertionState: SidebarHoverInsertionState
  slotHeight: number
  slotRef: Ref<HTMLLIElement>
}

export function TabsSidebarPhantomSlot({
  ghostRef,
  hoverInsertionState,
  slotHeight,
  slotRef,
}: TabsSidebarPhantomSlotProps) {
  // Cross-window hover phantom: the outer row reserves layout space,
  // while the inner ghost follows cursor IPC via direct transform writes.
  const shouldRenderGhost = hoverInsertionState.mode !== 'gap'
  const phantomFavicon = hoverInsertionState.group ? '' : hoverInsertionState.tab.favicon || ''
  const phantomTitle = hoverInsertionState.group
    ? `${hoverInsertionState.group.name} (${hoverInsertionState.group.tabs.length})`
    : hoverInsertionState.tab.title || ''

  return (
    <li
      key="tearout-hover-phantom"
      ref={slotRef}
      data-row-kind="phantom"
      data-phantom-mode={hoverInsertionState.mode ?? 'ghost'}
      data-tearout-hover-phantom="true"
      className="tabs-sidebar__item"
      style={{
        '--tabs-sidebar-phantom-height': `${slotHeight}px`,
      } as SidebarStyle}
    >
      {shouldRenderGhost ? (
        <div
          ref={ghostRef}
          className="tabs-sidebar__tab tabs-sidebar__phantom-ghost"
          data-active="false"
          data-hovered="false"
        >
          <SidebarFavicon src={phantomFavicon} />
          <span className="tabs-sidebar__title">{phantomTitle}</span>
        </div>
      ) : null}
    </li>
  )
}
