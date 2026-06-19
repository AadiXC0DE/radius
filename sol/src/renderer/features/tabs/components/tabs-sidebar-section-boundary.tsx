import type { CSSProperties, Ref } from 'react'

import type { SidebarSectionBoundaryModel } from '@renderer/features/tabs/lib/sidebar-sections'

type SectionBoundaryStyle = CSSProperties & {
  '--tabs-sidebar-section-boundary-y': string
}

type TabsSidebarSectionBoundaryProps = {
  boundary: SidebarSectionBoundaryModel
  boundaryRef?: Ref<HTMLDivElement>
}

export function TabsSidebarSectionBoundary({
  boundary,
  boundaryRef,
}: TabsSidebarSectionBoundaryProps) {
  return (
    <div
      ref={boundaryRef}
      className="tabs-sidebar__section-boundary"
      data-boundary-id={boundary.id}
      data-from-section={boundary.from}
      data-pending-drop={boundary.pendingDropActive ? 'true' : 'false'}
      data-preview-active={boundary.previewActive ? 'true' : 'false'}
      data-state={boundary.state}
      data-to-section={boundary.to}
      data-visible={boundary.visible ? 'true' : 'false'}
      style={{
        '--tabs-sidebar-section-boundary-y': `${boundary.top}px`,
      } as SectionBoundaryStyle}
    />
  )
}
