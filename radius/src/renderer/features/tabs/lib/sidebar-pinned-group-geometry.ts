import { resolveSidebarPinnedGroupBoundaryTop } from './sidebar-sections.ts'

export const SIDEBAR_PINNED_GROUP_MODEL_HEIGHT_PROPERTY =
  '--tabs-sidebar-pinned-groups-model-height'
export const SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY =
  '--tabs-sidebar-pinned-groups-runtime-height'
export const SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY =
  '--tabs-sidebar-section-boundary-runtime-y'

export type SidebarPinnedGroupModelGeometry = {
  heightPx: number
  rowsLength: number
}

export type SidebarPinnedGroupResolvedGeometry = {
  boundaryTop: number
  heightPx: number
  rowsLength: number
}

function roundedPx(value: number): string {
  return `${Math.round(value * 100) / 100}px`
}

export function resolveSidebarPinnedGroupGeometry(input: {
  model: SidebarPinnedGroupModelGeometry
  runtimeHeightPx: number | null
}): SidebarPinnedGroupResolvedGeometry {
  const runtimeActive = input.runtimeHeightPx !== null
  const heightPx = runtimeActive ? input.runtimeHeightPx : input.model.heightPx
  const rowsLength = runtimeActive
    ? heightPx > 0 ? 1 : 0
    : input.model.rowsLength

  return {
    boundaryTop: resolveSidebarPinnedGroupBoundaryTop({
      pinnedGroupHeight: heightPx,
      pinnedGroupRowsLength: rowsLength,
    }),
    heightPx,
    rowsLength,
  }
}

/**
 * Runtime drag projection owns only override variables. React keeps ownership
 * of the model variables, so clearing a runtime fallback reveals the current
 * structural projection instead of restoring stale pre-drag geometry.
 */
export function applySidebarPinnedGroupRuntimeGeometry(input: {
  boundaryElement: HTMLElement | null
  model: SidebarPinnedGroupModelGeometry
  runtimeHeightPx: number | null
  sectionElement: HTMLElement | null
}): SidebarPinnedGroupResolvedGeometry {
  const geometry = resolveSidebarPinnedGroupGeometry({
    model: input.model,
    runtimeHeightPx: input.runtimeHeightPx,
  })

  if (input.runtimeHeightPx === null) {
    input.sectionElement?.style.removeProperty(
      SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY,
    )
    input.boundaryElement?.style.removeProperty(
      SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY,
    )
    return geometry
  }

  input.sectionElement?.style.setProperty(
    SIDEBAR_PINNED_GROUP_RUNTIME_HEIGHT_PROPERTY,
    roundedPx(geometry.heightPx),
  )
  input.boundaryElement?.style.setProperty(
    SIDEBAR_SECTION_BOUNDARY_RUNTIME_Y_PROPERTY,
    roundedPx(geometry.boundaryTop),
  )
  return geometry
}
