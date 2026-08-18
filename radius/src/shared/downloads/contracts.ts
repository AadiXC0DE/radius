import type { BrowserShellBrowserSurface } from '@shared/browser-surfaces/contracts'
import type { DownloadEvent, DownloadRecord } from './types'

export const DOWNLOADS_LIST_CHANNEL = 'browser-shell:downloads:list'
export const DOWNLOADS_CANCEL_CHANNEL = 'browser-shell:downloads:cancel'
export const DOWNLOADS_PAUSE_CHANNEL = 'browser-shell:downloads:pause'
export const DOWNLOADS_RESUME_CHANNEL = 'browser-shell:downloads:resume'
export const DOWNLOADS_SHOW_IN_FOLDER_CHANNEL = 'browser-shell:downloads:show-in-folder'
export const DOWNLOADS_OPEN_CHANNEL = 'browser-shell:downloads:open'
export const DOWNLOADS_REMOVE_CHANNEL = 'browser-shell:downloads:remove'
export const DOWNLOADS_CLEAR_CHANNEL = 'browser-shell:downloads:clear'
export const DOWNLOADS_FILE_ICON_CHANNEL = 'browser-shell:downloads:file-icon'
export const DOWNLOADS_SHOW_NATIVE_POPOVER_CHANNEL = 'browser-shell:downloads:show-native-popover'
export const DOWNLOADS_CLOSE_NATIVE_POPOVER_CHANNEL = 'browser-shell:downloads:close-native-popover'
export const DOWNLOADS_SHOW_WARNING_CHANNEL = 'browser-shell:downloads:show-warning'
export const DOWNLOADS_IS_NATIVE_AVAILABLE_CHANNEL = 'browser-shell:downloads:is-native-available'
export const DOWNLOADS_TEST_ACTION_LOG_CHANNEL = 'browser-shell:downloads:test-action-log'
export const DOWNLOADS_TEST_CLEAR_ACTION_LOG_CHANNEL = 'browser-shell:downloads:test-clear-action-log'

export const DOWNLOADS_UPDATED_EVENT = 'browser-shell:downloads:updated'
export const DOWNLOADS_REMOVED_EVENT = 'browser-shell:downloads:removed'
export const DOWNLOADS_EVENT = 'browser-shell:downloads:event'
export const DOWNLOADS_NATIVE_CLEARED_EVENT = 'browser-shell:downloads:native-cleared'
export const DOWNLOADS_NATIVE_VIEW_ALL_EVENT = 'browser-shell:downloads:native-view-all'
export const DOWNLOADS_NATIVE_POPOVER_CLOSED_EVENT = 'browser-shell:downloads:native-popover-closed'

export interface DownloadIdRequest {
  id: string
}

export interface DownloadActionResponse {
  success: boolean
}

export interface DownloadsClearResponse {
  count: number
}

export interface DownloadsBrowserSurface extends BrowserShellBrowserSurface {
  type: 'downloads-popover'
  anchorHint: 'downloads-button'
}

export type DownloadsWarningBrowserSurface = BrowserShellBrowserSurface & {
  type:
    | 'download-dangerous-warning'
    | 'download-insecure-warning'
    | 'download-mixed-content-warning'
  anchorHint: 'downloads-button'
}

export interface DownloadsShowNativePopoverRequest {
  anchorX: number
  anchorY: number
  browserSurface?: DownloadsBrowserSurface
}

export interface DownloadsShowNativePopoverResponse {
  success: boolean
  browserSurface?: DownloadsBrowserSurface
}

export type DownloadsWarningKind = 'dangerous' | 'insecure' | 'mixed-content'

export interface DownloadsShowWarningRequest {
  downloadId?: string
  downloadGuid?: string
  kind: DownloadsWarningKind
  origin: string
  browserSurface?: DownloadsWarningBrowserSurface
  url: string
  savePath: string
  suggestedFilename?: string
  mimeType?: string
  dangerType?: string
  status?: 'warn' | 'block'
  initiatorOrigin?: string
}

export type DownloadsShowWarningResponse =
  | { action: 'discard' }
  | { action: 'keep' }

export interface DownloadTestActionLogEntry {
  action: 'open' | 'show-in-folder'
  id: string
  target: string
}

export type DownloadsListResponse = DownloadRecord[]
export type DownloadsEventPayload = DownloadEvent
