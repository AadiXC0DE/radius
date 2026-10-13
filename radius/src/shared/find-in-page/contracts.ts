export const FIND_IN_PAGE_SHOW_CHANNEL = 'browser-shell:find-in-page:show'
export const FIND_IN_PAGE_UPDATE_CHANNEL = 'browser-shell:find-in-page:update'
export const FIND_IN_PAGE_HIDE_CHANNEL = 'browser-shell:find-in-page:hide'
export const FIND_IN_PAGE_EVENT_CHANNEL = 'browser-shell:find-in-page:event'

export type FindInPageNativeAction =
  | 'query-changed'
  | 'next'
  | 'previous'
  | 'close'

export type FindInPageAppearance = 'light' | 'dark'

export interface FindInPageRect {
  x: number
  y: number
  width: number
  height: number
}

export interface FindInPageShowRequest {
  sessionId: string
  /** Authoritative native viewport identity when AppKit owns pane geometry. */
  targetWebContentsId?: number
  viewportRect: FindInPageRect
  value: string
  matchCount: number
  activeMatchOrdinal: number
  appearance?: FindInPageAppearance
}

export interface FindInPageUpdateRequest {
  sessionId: string
  /** Authoritative native viewport identity when AppKit owns pane geometry. */
  targetWebContentsId?: number
  viewportRect?: FindInPageRect
  value?: string
  matchCount?: number
  activeMatchOrdinal?: number
}

export interface FindInPageHideRequest {
  sessionId: string
}

export interface FindInPageNativeEvent {
  sessionId: string
  action: FindInPageNativeAction
  value?: string
}
