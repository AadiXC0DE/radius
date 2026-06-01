import type { SnapEdge } from './edge-snap-geometry'

export interface ToolbarPathConfig {
  /** Width of the flat center region when collapsed (default 96) */
  flareFlatWidth?: number
  /** Width of each S-curve flare wing when collapsed (default 64) */
  flareWidth?: number
  /** Width of the flat content region when expanded (varies per consumer) */
  expandedFlatWidth: number
  /** Corner radius of the expanded rounded rect (default 8) */
  radius?: number
  /** Height of the expanded toolbar (default 48) */
  height?: number
  /** Height of the collapsed flare tab (default 20) */
  collapsedHeight?: number
}

export interface ToolbarDimensions {
  maxWidth: number
  heightExpanded: number
  heightCollapsed: number
  basePathHeight: number
}

export function getToolbarDimensions(config: ToolbarPathConfig): ToolbarDimensions {
  const flareWidth = config.flareWidth ?? 64
  const flareFlatWidth = config.flareFlatWidth ?? 96
  const heightExpanded = config.height ?? 48
  const heightCollapsed = config.collapsedHeight ?? 20

  const maxWidth = flareFlatWidth + flareWidth * 2

  return {
    maxWidth,
    heightExpanded,
    heightCollapsed,
    basePathHeight: heightExpanded,
  }
}

/**
 * Generates an SVG path string for the toolbar shape.
 * Both collapsed (S-curve flare) and expanded (rounded rect) share the
 * same topology (8 segments) so framer-motion can interpolate between them.
 */
export function generateToolbarPath(
  expanded: boolean,
  edge: SnapEdge,
  config: ToolbarPathConfig
): string {
  const flareWidth = config.flareWidth ?? 64
  const flareFlatWidth = config.flareFlatWidth ?? 96
  const radius = config.radius ?? 8
  const h = config.height ?? 48

  const maxWidth = flareFlatWidth + flareWidth * 2
  const expandedTotalWidth = config.expandedFlatWidth + radius * 2
  const offset = (maxWidth - expandedTotalWidth) / 2

  if (expanded) {
    const left = offset
    const right = offset + expandedTotalWidth
    const c = radius * 0.55

    return `
      M ${left} ${h - radius}
      L ${left} ${radius}
      C ${left} ${radius - c}, ${left + radius - c} 0, ${left + radius} 0
      L ${right - radius} 0
      C ${right - radius + c} 0, ${right} ${radius - c}, ${right} ${radius}
      L ${right} ${h - radius}
      C ${right} ${h - radius + c}, ${right - radius + c} ${h}, ${right - radius} ${h}
      L ${left + radius} ${h}
      C ${left + radius - c} ${h}, ${left} ${h - radius + c}, ${left} ${h - radius}
      Z
    `
  }

  const fW = flareWidth
  const fFlat = flareFlatWidth

  if (edge === 'top') {
    return `
      M 0 0
      L 0 0
      C ${fW * 0.5} 0, ${fW * 0.5} ${h}, ${fW} ${h}
      L ${fW + fFlat} ${h}
      C ${fW + fFlat + fW * 0.5} ${h}, ${fW + fFlat + fW * 0.5} 0, ${maxWidth} 0
      L ${maxWidth} 0
      C ${maxWidth} 0, ${maxWidth} 0, ${maxWidth} 0
      L 0 0
      C 0 0, 0 0, 0 0
      Z
    `
  }
  if (edge === 'left') {
    return `
      M 0 ${h}
      L 0 ${h}
      C ${fW * 0.5} ${h}, ${fW * 0.5} 0, ${fW} 0
      L ${fW + fFlat} 0
      C ${fW + fFlat + fW * 0.5} 0, ${fW + fFlat + fW * 0.5} ${h}, ${maxWidth} ${h}
      L ${maxWidth} ${h}
      C ${maxWidth} ${h}, ${maxWidth} ${h}, ${maxWidth} ${h}
      L 0 ${h}
      C 0 ${h}, 0 ${h}, 0 ${h}
      Z
    `
  }
  if (edge === 'right') {
    return `
      M 0 0
      L 0 0
      C ${fW * 0.5} 0, ${fW * 0.5} ${h}, ${fW} ${h}
      L ${fW + fFlat} ${h}
      C ${fW + fFlat + fW * 0.5} ${h}, ${fW + fFlat + fW * 0.5} 0, ${maxWidth} 0
      L ${maxWidth} 0
      C ${maxWidth} 0, ${maxWidth} 0, ${maxWidth} 0
      L 0 0
      C 0 0, 0 0, 0 0
      Z
    `
  }
  // Default: bottom
  return `
    M 0 ${h}
    L 0 ${h}
    C ${fW * 0.5} ${h}, ${fW * 0.5} 0, ${fW} 0
    L ${fW + fFlat} 0
    C ${fW + fFlat + fW * 0.5} 0, ${fW + fFlat + fW * 0.5} ${h}, ${maxWidth} ${h}
    L ${maxWidth} ${h}
    C ${maxWidth} ${h}, ${maxWidth} ${h}, ${maxWidth} ${h}
    L 0 ${h}
    C 0 ${h}, 0 ${h}, 0 ${h}
    Z
  `
}
