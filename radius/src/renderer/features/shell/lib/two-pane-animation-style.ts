import type * as React from 'react'

export type PanelAnimationState = 'closed' | 'opening' | 'open' | 'closing'

export const TWO_PANE_OPEN_DURATION_MS = 180
export const TWO_PANE_CLOSE_DURATION_MS = TWO_PANE_OPEN_DURATION_MS
export const TWO_PANE_TIMING_FUNCTION = 'cubic-bezier(0.32, 0.72, 0, 1)'

/**
 * Build the `transition*` + `willChange` style block for an element
 * that participates in the two-pane open/close animation.
 *
 * Unifies what was previously copied three times across
 * `two-pane-layout.tsx` (left pane width, right pane transform, drag
 * handle transform). The duration zeroes out when we're in a steady
 * state so static updates don't trigger unwanted transitions.
 */
export function getAnimatedStyle(
  animState: PanelAnimationState,
  properties: string,
): React.CSSProperties {
  const isAnimating = animState === 'opening' || animState === 'closing'
  const duration = animState === 'opening'
    ? `${TWO_PANE_OPEN_DURATION_MS}ms`
    : animState === 'closing'
      ? `${TWO_PANE_CLOSE_DURATION_MS}ms`
      : '0ms'
  return {
    transitionProperty: properties,
    transitionDuration: duration,
    transitionTimingFunction: TWO_PANE_TIMING_FUNCTION,
    willChange: isAnimating ? properties : 'auto',
  }
}
