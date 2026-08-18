export const TEAROUT_BEGIN_CHANNEL = 'browser-shell:tearout:begin'
export const TEAROUT_UPDATE_CHANNEL = 'browser-shell:tearout:update'
export const TEAROUT_END_CHANNEL = 'browser-shell:tearout:end'
export const TEAROUT_CONSUME_PENDING_CHANNEL = 'browser-shell:tearout:consume-pending'
export const TEAROUT_HAS_PENDING_CHANNEL = 'browser-shell:tearout:has-pending'

export interface ScreenPoint {
  x: number
  y: number
}

export interface ScreenRect extends ScreenPoint {
  width: number
  height: number
}

export interface TearOutTabSnapshot {
  active: boolean
  favicons: string[]
  tabId: number
  title: string
  url: string
  webContentsId: number
}

export interface BeginTearOutRequest {
  closeSourceWindow: boolean
  pointer: ScreenPoint
  tab: TearOutTabSnapshot
  tabRect: ScreenRect
  transferToken: string
}

export interface BeginTearOutResponse {
  dragSessionId: string
  windowId: number
}

export interface UpdateTearOutRequest {
  dragSessionId: string
  pointer: ScreenPoint
}

export interface EndTearOutRequest {
  dragSessionId: string
}

export interface PendingTearOutAdoption {
  transferToken: string
}
