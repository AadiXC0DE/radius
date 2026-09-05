export const FOCUS_DEBUG_RUN_ID = 'radius-focus-race-v1'
export const FOCUS_DEBUG_MAX_EVENTS = 256

export interface FocusDebugEvent {
  sequence: number
  atMs: number
  event: string
  data: Record<string, unknown>
}
