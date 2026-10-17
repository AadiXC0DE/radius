import type {
  DesktopUpdateChannel,
  DesktopUpdatePolicyResponse,
  DesktopUpdateRollout,
  ReleaseKitBuildMetadata,
} from '@sandbox-technologies/release-kit/desktop'

export const UPDATE_GET_STATE_CHANNEL = 'radiusbrowser:updates:get-state'
export const UPDATE_CHECK_CHANNEL = 'radiusbrowser:updates:check'
export const UPDATE_DOWNLOAD_CHANNEL = 'radiusbrowser:updates:download'
export const UPDATE_INSTALL_CHANNEL = 'radiusbrowser:updates:install'
export const UPDATE_SET_CHANNEL_CHANNEL = 'radiusbrowser:updates:set-channel'
export const UPDATE_STATE_EVENT = 'radiusbrowser:updates:state'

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

export type RadiusBrowserBuildMetadata = ReleaseKitBuildMetadata

export type BrowserShellUpdateState = {
  status: BrowserShellUpdateStatus
  currentVersion: string
  buildMetadata: RadiusBrowserBuildMetadata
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
  installInProgress?: boolean
  dev?: {
    forceUpdateButtonVisible?: boolean
  }
}

export type BrowserShellUpdateActionResult = {
  ok: boolean
  state: BrowserShellUpdateState
  error?: string
}
