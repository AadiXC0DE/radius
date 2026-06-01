export type DownloadStatus = 'progressing' | 'paused' | 'interrupted' | 'completed' | 'cancelled' | 'failed'

export type DownloadRecord = {
  id: string
  url: string
  filename: string
  savePath: string
  receivedBytes: number
  totalBytes: number
  bytesPerSecond: number
  status: DownloadStatus
  startedAt: number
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
