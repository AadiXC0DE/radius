import type { NativeDownloadsSnapshot } from '@shared/downloads/types'

import { createMacNativeDownloadsBridge } from './native-downloads-bridge'

const PREVIEW_SNAPSHOT: NativeDownloadsSnapshot = {
  downloads: [
    {
      id: 'dev-downloads-preview-progressing',
      filename: '100MB-progressing.bin',
      secondaryText: '42.1 MB/100.0 MB • 2m',
      status: 'progressing',
      progress: 0.42,
      fileIconDataUrl: '',
    },
    {
      id: 'dev-downloads-preview-paused',
      filename: '100MB-paused.bin',
      secondaryText: 'Paused • 18.4 MB/100.0 MB',
      status: 'paused',
      progress: 0.18,
      fileIconDataUrl: '',
    },
    {
      id: 'dev-downloads-preview-completed',
      filename: '100MB (1).bin',
      secondaryText: 'bin',
      status: 'completed',
      progress: 1,
      fileIconDataUrl: '',
    },
    {
      id: 'dev-downloads-preview-cancelled',
      filename: '100MB-cancelled.bin',
      secondaryText: 'Cancelled',
      status: 'cancelled',
      progress: 0,
      fileIconDataUrl: '',
    },
    {
      id: 'dev-downloads-preview-interrupted',
      filename: '100MB-interrupted.bin',
      secondaryText: 'Interrupted',
      status: 'interrupted',
      progress: 0,
      fileIconDataUrl: '',
    },
    {
      id: 'dev-downloads-preview-failed',
      filename: '100MB-failed.bin',
      secondaryText: 'Failed',
      status: 'failed',
      progress: 0,
      fileIconDataUrl: '',
    },
  ],
}

export function showDevNativeDownloadsPreview(): boolean {
  if (process.platform !== 'darwin') return false
  return createMacNativeDownloadsBridge().showPreviewWindow(PREVIEW_SNAPSHOT)
}

export function closeDevNativeDownloadsPreview(): boolean {
  if (process.platform !== 'darwin') return false
  return createMacNativeDownloadsBridge().closePreviewWindow()
}

export function isDevNativeDownloadsPreviewVisible(): boolean {
  if (process.platform !== 'darwin') return false
  return createMacNativeDownloadsBridge().isPreviewWindowVisible()
}
