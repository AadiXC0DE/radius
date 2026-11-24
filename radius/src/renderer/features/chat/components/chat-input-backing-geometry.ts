interface BottomEdgeRect {
  bottom: number
}

export function getChatInputBackingBottomExtensionPx(
  inputFrameRect: BottomEdgeRect,
  inputShellAnchorRect: BottomEdgeRect,
): number {
  return Math.max(0, Math.ceil(inputFrameRect.bottom - inputShellAnchorRect.bottom))
}

export function measureChatInputBackingBottomExtensionPx(inputFrame: HTMLElement): number {
  const inputShellAnchor = inputFrame.querySelector<HTMLElement>('[data-chat-input-shell-anchor]')
  if (!inputShellAnchor) return 0

  return getChatInputBackingBottomExtensionPx(
    inputFrame.getBoundingClientRect(),
    inputShellAnchor.getBoundingClientRect(),
  )
}

/**
 * Height of the input frame that the start greeting is centered above.
 *
 * The default-browser suggestion sits inside the frame, above the composer.
 * It is excluded so the greeting keeps its place when the suggestion appears
 * or is dismissed, with no dependence on when the next measurement runs.
 */
export function getStartGreetingBottomInsetPx(
  inputFrameHeight: number,
  suggestionBlockHeight: number,
): number {
  return Math.max(0, Math.ceil(inputFrameHeight - Math.max(0, suggestionBlockHeight)))
}

export function measureStartGreetingBottomInsetPx(
  inputFrame: HTMLElement,
  inputFrameHeight: number,
): number {
  const suggestion = inputFrame.querySelector<HTMLElement>('.newtab-default-browser-prompt')
  if (!suggestion) return getStartGreetingBottomInsetPx(inputFrameHeight, 0)
  const marginBottom = Number.parseFloat(window.getComputedStyle(suggestion).marginBottom)
  return getStartGreetingBottomInsetPx(
    inputFrameHeight,
    suggestion.getBoundingClientRect().height + (Number.isFinite(marginBottom) ? marginBottom : 0),
  )
}
