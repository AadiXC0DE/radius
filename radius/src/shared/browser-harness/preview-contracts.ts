/**
 * Agent browser preview: a downscaled still of the tab a chat's agent is
 * driving, pushed from main to the renderer that owns the chat turn after
 * browser tool calls. The model never sees these frames; they exist only so
 * the user can watch the agent work in a picture-in-picture window.
 */
export const BROWSER_HARNESS_PREVIEW_FRAME_EVENT = 'browser-shell:browser-harness-preview:frame'
export const BROWSER_HARNESS_PREVIEW_END_EVENT = 'browser-shell:browser-harness-preview:end'
export const BROWSER_HARNESS_PREVIEW_VISIBILITY_EVENT = 'browser-shell:browser-harness-preview:visibility'
export const BROWSER_HARNESS_PREVIEW_RESUME_CHANNEL = 'browser-shell:browser-harness-preview:resume'

export type BrowserHarnessPreviewResumeRequest = {
  epoch: number
  conversationId: string
  requestId: string
  turnId: string
  targets: number[]
}

export type BrowserHarnessPreviewResumeResponse = {
  epoch: number
  /** Null is unknown, never permission to show a cached preview. */
  revision: string | null
  targets: Array<{ targetWebContentsId: number; targetVisible: boolean | null }>
}

export type BrowserHarnessPreviewFrame = {
  conversationId: string
  requestId: string
  turnId: string
  /** Monotonic per turn; the renderer drops frames older than the one it shows. */
  sequence: number
  targetWebContentsId: number
  /** `data:image/jpeg;base64,…`, longest side at most BROWSER_HARNESS_PREVIEW_MAX_SIDE_PX. */
  dataUrl: string
  width: number
  height: number
  url: string
  title: string
  /** The driven tab is already on screen, so a preview would only duplicate it. */
  targetVisible: boolean
  capturedAt: number
}

export type BrowserHarnessPreviewEnd = {
  conversationId: string | null
  requestId: string
  turnId: string
}

/**
 * A previewed tab came on screen or left it (the user switched tabs) between
 * screenshots, so the preview can hide or show that tab's tile right away.
 */
export type BrowserHarnessPreviewVisibility = {
  conversationId: string
  requestId: string
  turnId: string
  targetWebContentsId: number
  targetVisible: boolean
  /** Trusted main-process retirement; remove the tile, not just its visibility. */
  targetClosed?: true
}

export const BROWSER_HARNESS_PREVIEW_MAX_SIDE_PX = 960
