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
