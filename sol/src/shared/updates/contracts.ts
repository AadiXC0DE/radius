import type {
  DesktopUpdateChannel,
  DesktopUpdatePolicyResponse,
  DesktopUpdateRollout,
  ReleaseKitBuildMetadata,
} from '@sandbox-technologies/release-kit/desktop'

export const UPDATE_GET_STATE_CHANNEL = 'solbrowser:updates:get-state'
export const UPDATE_CHECK_CHANNEL = 'solbrowser:updates:check'
export const UPDATE_DOWNLOAD_CHANNEL = 'solbrowser:updates:download'
export const UPDATE_INSTALL_CHANNEL = 'solbrowser:updates:install'
export const UPDATE_SET_CHANNEL_CHANNEL = 'solbrowser:updates:set-channel'
export const UPDATE_STATE_EVENT = 'solbrowser:updates:state'

export type BrowserShellUpdateStatus =
  | 'idle'
  | 'checking'
  | 'update-available'
  | 'no-update'
  | 'downloading'
  | 'downloaded'
  | 'ready-to-install'
  | 'installing'
  | 'error'
  | 'forced-update-required'

export type SolBrowserBuildMetadata = ReleaseKitBuildMetadata

export type BrowserShellUpdateState = {
  status: BrowserShellUpdateStatus
  currentVersion: string
  buildMetadata: SolBrowserBuildMetadata
  updateChecksEnabled: boolean
  channel: DesktopUpdateChannel
  requestedChannel: DesktopUpdateChannel
  version?: string
  releaseNotes?: string
  progress?: number
  message?: string
  error?: string
  lastCheckedAt?: string
  forced?: boolean
  forceReason?: string
  minSupportedVersion?: string
  rollout?: DesktopUpdateRollout & {
    bucket?: number
    bucketKey?: string
    bucketValue?: string
    eligible?: boolean
  }
  policy?: DesktopUpdatePolicyResponse
  canDownload?: boolean
  canInstall?: boolean
  dev?: {
    forceUpdateButtonVisible?: boolean
  }
}

export type BrowserShellUpdateActionResult = {
  ok: boolean
  state: BrowserShellUpdateState
  error?: string
}
