import type { DownloadRecord } from './types'
import { isDownloadAwaitingTargetConfirmation } from '@shared/downloads/visibility'

export const DOWNLOADS_MINIMUM_PROGRESS_MS = 320
export const DOWNLOADS_COMPLETION_SHIMMER_MS = 480

export type MinimumDownloadProgress = {
  downloadId: string
  startedAt: number
  completionStartedAt: number | null
  completionDeadline: number | null
  completionStartProgress: number
}

function normalizedProgress(download: DownloadRecord): number {
  const fraction = download.progress.fraction
  if (fraction === null) return 0.18
  return Math.max(0.1, Math.min(1, fraction))
}

export function updateMinimumDownloadProgress(
  current: MinimumDownloadProgress | null,
  download: DownloadRecord,
  observedAt: number,
): MinimumDownloadProgress | null {
  if (isDownloadAwaitingTargetConfirmation(download)) {
    return current?.downloadId === download.id ? null : current
  }

  if (download.state === 'active' || download.state === 'paused') {
    if (current?.downloadId === download.id && current.completionDeadline === null) {
      return current
    }

    return {
      downloadId: download.id,
      startedAt: observedAt,
      completionStartedAt: null,
      completionDeadline: null,
      completionStartProgress: normalizedProgress(download),
    }
  }

  if (current?.downloadId !== download.id) return current
  if (download.state !== 'completed') return null
  if (current.completionDeadline !== null) return current

  const completionDeadline = current.startedAt + DOWNLOADS_MINIMUM_PROGRESS_MS
  const elapsedFraction = (observedAt - current.startedAt) / DOWNLOADS_MINIMUM_PROGRESS_MS

  return {
    ...current,
    completionStartedAt: observedAt,
    completionDeadline: Math.max(observedAt, completionDeadline),
    completionStartProgress: Math.max(
      current.completionStartProgress,
      Math.min(0.9, elapsedFraction),
    ),
  }
}
