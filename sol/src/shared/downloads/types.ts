export type DownloadStatus = 'progressing' | 'paused' | 'interrupted' | 'completed' | 'cancelled' | 'failed'

export type DownloadSnapshotState = 'active' | 'paused' | 'completed' | 'cancelled' | 'interrupted' | 'failed'

export type DownloadProgress = {
  receivedBytes: number
  totalBytes: number | null
  bytesPerSecond: number
  fraction: number | null
}

export type DownloadCapabilities = {
  canPause: boolean
  canResume: boolean
  canCancel: boolean
  canOpen: boolean
  canShowInFolder: boolean
}

export type DownloadSnapshot = {
  id: string
  url: string
  filename: string
  savePath: string
  state: DownloadSnapshotState
  stateReason?: string
  progress: DownloadProgress
  capabilities: DownloadCapabilities
  startedAt: number
  completedAt?: number
}

export type DownloadRecord = DownloadSnapshot & {
  importedAt?: number
  receivedBytes: number
  totalBytes: number
  bytesPerSecond: number
  status: DownloadStatus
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
  secondaryText: string
  status: string
  progress: number
  fileIconDataUrl: string
}

export type NativeDownloadsSnapshot = {
  downloads: NativeDownloadItem[]
}
