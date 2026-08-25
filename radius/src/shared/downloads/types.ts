export type DownloadStatus = 'progressing' | 'paused' | 'interrupted' | 'completed' | 'cancelled' | 'failed'

export type DownloadSnapshotState = 'active' | 'paused' | 'completed' | 'cancelled' | 'interrupted' | 'failed'

export type DownloadLifecycleStage =
  | 'downloading'
  | 'unknown-size'
  | 'paused'
  | 'finalizing'
  | 'waiting-for-decision'
  | 'interrupted-resumable'
  | 'interrupted'
  | 'completed'
  | 'completed-opened'
  | 'missing'
  | 'cancelled'
  | 'failed'

export type DownloadEventType =
  | 'download-created'
  | 'download-target-determined'
  | 'download-progress'
  | 'download-paused'
  | 'download-resumed'
  | 'download-danger-prompted'
  | 'download-danger-resolved'
  | 'download-completion-pending'
  | 'download-completed'
  | 'download-interrupted'
  | 'download-cancelled'
  | 'download-opened'
  | 'download-removed'
  | 'download-history-changed'

export type DownloadProgress = {
  receivedBytes: number
  totalBytes: number | null
  bytesPerSecond: number
  fraction: number | null
  percent?: number
  timeRemainingSeconds?: number | null
  uploadedBytes?: number
  receivedSlices?: Array<{
    offset: number
    receivedBytes: number
    finished: boolean
  }>
  allDataSaved?: boolean
  isUnknownSize?: boolean
  isFinalizing?: boolean
}

export type DownloadCapabilities = {
  canPause: boolean
  canResume: boolean
  canCancel: boolean
  canOpen: boolean
  canShowInFolder: boolean
  canRemove?: boolean
  canRetry?: boolean
  canDiscard?: boolean
  canKeep?: boolean
}

export type DownloadIdentity = {
  id: string
  guid?: string
  stableId?: string
  profilePath?: string
  offTheRecord?: boolean
  frameTreeNodeId?: number
  renderProcessId?: number
  renderFrameRoutingId?: number
}

export type DownloadSource = {
  url: string
  originalUrl?: string
  finalUrl?: string
  urlChain?: string[]
  referrerUrl?: string
  tabUrl?: string
  tabReferrerUrl?: string
  requestInitiator?: string
  hasUserGesture?: boolean
  remoteAddress?: string
}

export type DownloadResponseMetadata = {
  mimeType?: string
  originalMimeType?: string
  contentDisposition?: string
  etag?: string
  lastModified?: string
  remoteAddress?: string
}

export type DownloadFileMetadata = {
  filename?: string
  displayFilename?: string
  suggestedFilename?: string
  savePath?: string
  targetPath?: string
  currentPath?: string
  temporaryPath?: string
  forcedPath?: string
  targetDisposition?: string
  externallyRemoved?: boolean
  exists?: boolean
  hashSha256?: string
  opened?: boolean
  openWhenComplete?: boolean
}

export type DownloadLifecycle = {
  nativeState?: string
  state?: DownloadSnapshotState
  stateReason?: string
  paused?: boolean
  resumable?: boolean
  done?: boolean
  terminal?: boolean
  opened?: boolean
  openWhenComplete?: boolean
  interruptReason?: string
}

export type DownloadSafety = {
  dangerous?: boolean
  insecure?: boolean
  dangerType?: string
  dangerTypeValue?: number
  insecureStatus?: string
  insecureStatusValue?: number
  warningKind?: 'none' | 'dangerous' | 'insecure' | 'mixed-content' | string
  promptState?: 'none' | 'waiting' | 'kept' | 'discarded' | 'blocked' | string
  status?: 'none' | 'warn' | 'block' | string
  userDecision?: 'keep' | 'discard'
}

export type DownloadSnapshot = {
  id: string
  guid?: string
  url: string
  originalUrl?: string
  finalUrl?: string
  urlChain?: string[]
  filename: string
  savePath: string
  state: DownloadSnapshotState
  stateReason?: string
  progress: DownloadProgress
  capabilities: DownloadCapabilities
  startedAt: number
  completedAt?: number
  identity?: DownloadIdentity
  source?: DownloadSource
  response?: DownloadResponseMetadata
  file?: DownloadFileMetadata
  lifecycle?: DownloadLifecycle
  safety?: DownloadSafety
}

export type DownloadRecord = DownloadSnapshot & {
  importedAt?: number
  lifecycleStage: DownloadLifecycleStage
  receivedBytes: number
  totalBytes: number
  bytesPerSecond: number
  status: DownloadStatus
}

export type DownloadEvent = {
  type: DownloadEventType
  snapshot?: DownloadRecord
  id?: string
  changedFields: string[]
  occurredAt: number
}

export type NativeDownloadsAction =
  | { type: 'clear' }
  | { type: 'open'; id: string }
  | { type: 'show-in-folder'; id: string }
  | { type: 'cancel'; id: string }
  | { type: 'pause'; id: string }
  | { type: 'resume'; id: string }
  | { type: 'view-all' }
  | { type: 'popover-closed' }
  | { type: 'noop'; reason?: string }

export type NativeDownloadItem = {
  id: string
  filename: string
  filePath?: string
  secondaryText: string
  status: string
  progress: number
  fileIconDataUrl: string
  canPause?: boolean
  canResume?: boolean
  canCancel?: boolean
  canOpen?: boolean
  canShowInFolder?: boolean
}

export type NativeDownloadsSnapshot = {
  downloads: NativeDownloadItem[]
}
