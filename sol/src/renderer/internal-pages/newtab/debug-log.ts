export function summarizeDebugElement(node: EventTarget | Element | null | undefined) {
  if (!(node instanceof Element)) return null
  const rect = node.getBoundingClientRect()
  const style = window.getComputedStyle(node)
  return {
    tag: node.tagName,
    id: node.id || '',
    className: typeof node.className === 'string' ? node.className : '',
    text: (node.textContent || '').trim().slice(0, 80),
    hover: node.matches(':hover'),
    background: style.backgroundColor,
    color: style.color,
    pointerEvents: style.pointerEvents,
    zIndex: style.zIndex,
    ariaExpanded: node.getAttribute('aria-expanded') ?? '',
    ariaHasPopup: node.getAttribute('aria-haspopup') ?? '',
    role: node.getAttribute('role') ?? '',
    rect: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    },
  }
}

export function logNewtabSplitDebug(
  _location: string,
  _hypothesisId: string,
  _message: string,
  _data: Record<string, unknown> = {},
): void {}
