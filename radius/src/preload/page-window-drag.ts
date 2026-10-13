import {
  PAGE_WINDOW_DRAG_THRESHOLD,
  PAGE_WINDOW_DRAG_TOP_HEIGHT,
} from '../shared/window/contracts'

const containers = new Set(['HTML', 'BODY', 'DIV', 'MAIN', 'SECTION', 'HEADER', 'NAV', 'ARTICLE', 'ASIDE', 'FOOTER'])
const interactive = 'a,button,input,textarea,select,option,label,summary,details,iframe,object,embed,canvas,svg,img,video,audio,[contenteditable]:not([contenteditable="false"]),[tabindex],[role]:not([role="presentation"]):not([role="none"]),[draggable="true"],[data-no-window-drag]'
const mouseHandlers = ['onclick', 'ondblclick', 'onmousedown', 'onmouseup', 'onmousemove', 'onpointerdown', 'onpointermove', 'ondragstart']

/** This is a hit test, not an overlay or a CSS drag region. Unknown content
 * stays with the page, including closed shadow roots and custom elements. */
export function isEmptyPageTopPoint(doc: Document, x: number, y: number): boolean {
  const view = doc.defaultView
  if (!view || doc.fullscreenElement || doc.pointerLockElement
    || !Number.isFinite(x) || !Number.isFinite(y)
    || x < 0 || y < 0 || y >= PAGE_WINDOW_DRAG_TOP_HEIGHT
    || x >= doc.documentElement.clientWidth || y >= doc.documentElement.clientHeight) return false
  const target = doc.elementFromPoint(x, y)
  if (!target || !containers.has(target.tagName)) return false
  for (let element: Element | null = target; element; element = element.parentElement) {
    if (!containers.has(element.tagName) || element.matches(interactive) || element.shadowRoot
      || mouseHandlers.some(name => element.hasAttribute(name))) return false
    const style = view.getComputedStyle(element)
    if (!['auto', 'default'].includes(style.cursor)
      || style.getPropertyValue('-webkit-app-region') === 'no-drag') return false
  }
  // A container's bounding box includes its text and whitespace. Check the
  // actual glyph at the pointer, rather than treating the whole box as blank.
  const caret = (doc as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }).caretRangeFromPoint?.(x, y)
  if (!caret) return false
  if (caret.startContainer.nodeType === Node.TEXT_NODE) {
    const text = caret.startContainer.textContent ?? ''
    for (const offset of [caret.startOffset - 1, caret.startOffset]) {
      if (offset < 0 || offset >= text.length || !text[offset]?.trim()) continue
      const glyph = doc.createRange()
      glyph.setStart(caret.startContainer, offset)
      glyph.setEnd(caret.startContainer, offset + 1)
      if (Array.from(glyph.getClientRects()).some(rect =>
        x >= rect.left - 1 && x <= rect.right + 1 && y >= rect.top - 1 && y <= rect.bottom + 1,
      )) return false
    }
  }
  return true
}

/** Passive observation gives the website the entire click/selection sequence.
 * Only a still-unclaimed blank-space drag is offered to the native host. */
export function installPageWindowDrag(
  view: Window,
  begin: (point: { screenX: number; screenY: number }) => void,
): () => void {
  const doc = view.document
  if (view.top !== view || /^(chrome:|devtools:)$/.test(view.location.protocol)) return () => {}
  let down: PointerEvent | null = null
  let mouseDown: MouseEvent | null = null
  let mouseMove: MouseEvent | null = null
  let pending = false
  let disposed = false
  const cancel = () => { down = null; mouseDown = null; mouseMove = null }
  const unclaimed = (event: PointerEvent) => event.isTrusted && !event.defaultPrevented
    && event.isPrimary && event.pointerType === 'mouse' && event.buttons === 1
    && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey
  const selectionIsEmpty = () => doc.getSelection()?.isCollapsed !== false
  const pointerDown = (raw: Event) => {
    cancel()
    const event = raw as PointerEvent
    if (unclaimed(event) && event.button === 0 && event.detail <= 1 && selectionIsEmpty()
      && isEmptyPageTopPoint(doc, event.clientX, event.clientY)) down = event
  }
  const recordMouseDown = (raw: Event) => {
    if (!down) return
    mouseDown = raw as MouseEvent
    if (mouseDown.detail > 1) cancel()
  }
  const recordMouseMove = (raw: Event) => { if (down) mouseMove = raw as MouseEvent }
  const pointerMove = (raw: Event) => {
    const event = raw as PointerEvent
    if (!down || event.pointerId !== down.pointerId) return
    if (!unclaimed(event)) { cancel(); return }
    if (pending || Math.hypot(event.screenX - down.screenX, event.screenY - down.screenY) < PAGE_WINDOW_DRAG_THRESHOLD) return
    const origin = down
    pending = true
    // Run after pointer AND compatibility mouse listeners/default actions.
    view.setTimeout(() => {
      pending = false
      if (disposed || down !== origin) return
      if (!unclaimed(origin) || !unclaimed(event) || mouseDown?.defaultPrevented || mouseMove?.defaultPrevented
        || !selectionIsEmpty() || doc.fullscreenElement || doc.pointerLockElement
        || (origin.target as Element | null)?.hasPointerCapture?.(origin.pointerId)
        || !isEmptyPageTopPoint(doc, origin.clientX, origin.clientY)) { cancel(); return }
      cancel()
      begin({ screenX: event.screenX, screenY: event.screenY })
    }, 0)
  }
  const listeners: Array<[string, EventListener]> = [
    ['pointerdown', pointerDown], ['mousedown', recordMouseDown], ['pointermove', pointerMove], ['mousemove', recordMouseMove],
    ...['pointerup', 'pointercancel', 'gotpointercapture', 'dragstart', 'scroll', 'wheel', 'blur', 'pagehide', 'contextmenu']
      .map(name => [name, cancel] as [string, EventListener]),
  ]
  for (const [name, listener] of listeners) view.addEventListener(name, listener, { capture: true, passive: true })
  return () => {
    disposed = true; cancel()
    for (const [name, listener] of listeners) view.removeEventListener(name, listener, true)
  }
}
