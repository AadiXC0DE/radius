/**
 * Wire-protocol encoder translating browser pointer, wheel, and keyboard events
 * into the exact JSON messages consumed by `xnulinux/tools/hosted/xnu-stream.py`
 * over the WebRTC `'input'` data channel.
 */
export type CloudVmInputMessage =
  | { t: 'm'; x: number; y: number; mods: number }
  | { t: 'b'; x: number; y: number; b: number; d: 0 | 1; mods: number }
  | { t: 's'; x: number; y: number; mods: number }
  | { t: 'k'; c: string; d: 0 | 1; mods: number }
  | { t: 'release' }

export interface ModifierEventLike {
  shiftKey?: boolean
  ctrlKey?: boolean
  altKey?: boolean
  metaKey?: boolean
}

/** Matches `xnu-stream.py` `MODIFIERS = ((1, Meta), (2, Control), (4, Alt), (8, Shift))`. */
export function modifierMask(event: ModifierEventLike): number {
  return (event.metaKey ? 1 : 0)
    | (event.ctrlKey ? 2 : 0)
    | (event.altKey ? 4 : 0)
    | (event.shiftKey ? 8 : 0)
}

export interface VideoRectLike {
  left: number
  top: number
  width: number
  height: number
}

/**
 * Maps client coordinates onto `[0, 1] x [0, 1]` inside the visible rendered
 * frame of an `object-contain` `<video>` element (accounting for letterboxing).
 */
export function normalizedVideoPoint(
  clientX: number,
  clientY: number,
  rect: VideoRectLike,
  videoWidth: number,
  videoHeight: number,
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 }
  let contentLeft = rect.left
  let contentTop = rect.top
  let contentWidth = rect.width
  let contentHeight = rect.height
  if (videoWidth > 0 && videoHeight > 0) {
    const videoAspect = videoWidth / videoHeight
    const boxAspect = rect.width / rect.height
    if (boxAspect > videoAspect) {
      contentWidth = rect.height * videoAspect
      contentLeft = rect.left + (rect.width - contentWidth) / 2
    } else if (boxAspect < videoAspect) {
      contentHeight = rect.width / videoAspect
      contentTop = rect.top + (rect.height - contentHeight) / 2
    }
  }
  const x = Math.min(1, Math.max(0, (clientX - contentLeft) / contentWidth))
  const y = Math.min(1, Math.max(0, (clientY - contentTop) / contentHeight))
  return { x, y }
}

export function encodePointerMove(x: number, y: number, mods: number): CloudVmInputMessage {
  return { t: 'm', x, y, mods }
}

export function encodePointerButton(
  x: number,
  y: number,
  button: number,
  down: boolean,
  mods: number,
): CloudVmInputMessage {
  return { t: 'b', x, y, b: button, d: down ? 1 : 0, mods }
}

export function encodeWheelScroll(dx: number, dy: number, mods: number): CloudVmInputMessage {
  return { t: 's', x: Math.round(dx), y: Math.round(dy), mods }
}

export function encodeKeyEvent(code: string, down: boolean, mods: number): CloudVmInputMessage {
  return { t: 'k', c: code, d: down ? 1 : 0, mods }
}

export function encodeReleaseAll(): CloudVmInputMessage {
  return { t: 'release' }
}

/**
 * Synthesizes Cmd+Space inside the hosted macOS guest (releasing Option first
 * in case the trigger was Option+Space, so macOS opens Spotlight rather than
 * Finder's Option+Cmd+Space search window).
 */
export function encodeSpotlightShortcut(): CloudVmInputMessage[] {
  return [
    encodeKeyEvent('AltLeft', false, 0),
    encodeKeyEvent('AltRight', false, 0),
    encodeKeyEvent('MetaLeft', true, 1),
    encodeKeyEvent('Space', true, 1),
    encodeKeyEvent('Space', false, 1),
    encodeKeyEvent('MetaLeft', false, 0),
  ]
}
