import * as React from 'react'

const STREAMING_TOKEN_ANIMATION_NAME = 'streaming-token-in'

/**
 * When `useStreamingDrain` reveals a hidden-tab backlog in one step, every
 * word in that backlog mounts as a fresh `.streaming-token` span and would
 * run the 150 ms fade together, so a paragraph the model finished while the
 * tab was in the background still visibly re-animates on return. Jump those
 * fades straight to their end state before the first paint. Tokens that
 * arrive afterwards are new mounts and animate normally.
 */
export function useSettleStreamingTokenFades(
  containerRef: React.RefObject<HTMLElement | null>,
  settledVersion: number,
): void {
  React.useLayoutEffect(() => {
    if (settledVersion === 0) return
    const container = containerRef.current
    if (!container || typeof container.getAnimations !== 'function') return
    for (const animation of container.getAnimations({ subtree: true })) {
      if ((animation as CSSAnimation).animationName === STREAMING_TOKEN_ANIMATION_NAME) {
        animation.finish()
      }
    }
  }, [containerRef, settledVersion])
}
