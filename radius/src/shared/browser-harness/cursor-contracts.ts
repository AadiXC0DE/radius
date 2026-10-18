export const BROWSER_HARNESS_CURSOR_MOVE_EVENT = 'browser-shell:browser-harness-cursor:move'
export const BROWSER_HARNESS_CURSOR_HIDE_EVENT = 'browser-shell:browser-harness-cursor:hide'
export const BROWSER_HARNESS_CURSOR_ACK_CHANNEL = 'browser-shell:browser-harness-cursor:ack'
export const BROWSER_HARNESS_CURSOR_NATIVE_MOVE_CHANNEL = 'browser-shell:browser-harness-cursor:native-move'
export const BROWSER_HARNESS_CURSOR_NATIVE_HIDE_CHANNEL = 'browser-shell:browser-harness-cursor:native-hide'

export type BrowserHarnessCursorAction =
  | 'move'
  | 'click'
  | 'double_click'
  | 'drag'
  | 'scroll'
  | 'dom_click'
  | 'dom_double_click'
  | 'dom_scroll'
  | 'dom_type'
  | 'autofill_trigger'
  | 'type'
  | 'read'
  | 'navigate'

export type BrowserHarnessCursorPoint = {
  x: number
  y: number
}

export type BrowserHarnessCursorMoveEvent = {
  sequence: number
  requestId: string
  turnId: string
  targetWebContentsId: number
  x: number
  y: number
  action: BrowserHarnessCursorAction
  path?: BrowserHarnessCursorPoint[]
}

export type BrowserHarnessCursorHideEvent = {
  requestId: string
  turnId: string
  targetWebContentsId?: number
}

export type BrowserHarnessCursorAck = {
  sequence: number
  requestId: string
  turnId: string
  targetWebContentsId: number
  visible: boolean
  animated: boolean
  reason?: string
}

export type BrowserHarnessCursorNativeMoveRequest = {
  promptId: string
  screenX: number
  screenY: number
  action: BrowserHarnessCursorAction
  path?: BrowserHarnessCursorPoint[]
  animationDurationMs?: number
  /** Native-shell content bounds, in window content DIPs. */
  viewport?: { x: number; y: number; width: number; height: number }
  points?: Array<BrowserHarnessCursorPoint & { t: number; heading?: number }>
  /** Stable across label/theme/input-state refreshes of the same trajectory. */
  motionId?: number
  accentColor?: string
  textColor?: string
  label?: string
  pressed?: boolean
}

export type BrowserHarnessCursorNativeHideRequest = {
  promptId: string
}
