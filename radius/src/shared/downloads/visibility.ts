import type { DownloadRecord } from './types'

export const DOWNLOADS_TRAY_RECENCY_MS = 24 * 60 * 60 * 1000
export const DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS = DOWNLOADS_TRAY_RECENCY_MS

export function isActiveDownload(item: DownloadRecord): boolean {
  return item.state === 'active' || item.state === 'paused'
}

export function isDownloadAwaitingTargetConfirmation(item: DownloadRecord): boolean {
  if (item.file?.targetDisposition !== 'prompt') return false

  const confirmedTarget = item.file.targetPath || item.file.savePath || item.savePath
  return confirmedTarget.trim().length === 0
}

export function isResumableInterruptedDownload(item: DownloadRecord): boolean {
  return item.state === 'interrupted' && item.capabilities.canResume === true
}

export function isTerminalDownload(item: DownloadRecord): boolean {
  return !isActiveDownload(item)
}

export function getDownloadTerminalTime(item: DownloadRecord): number {
  return item.completedAt ?? item.startedAt
}

function getDownloadRecentTime(item: DownloadRecord): number {
  return Math.max(getDownloadTerminalTime(item), item.importedAt ?? 0)
}

export function getSortedDownloads(downloads: DownloadRecord[]): DownloadRecord[] {
  return [...downloads].sort((a, b) => {
    const rank = (item: DownloadRecord) => {
      if (item.state === 'active') return 0
      if (item.state === 'paused') return 1
      if (isResumableInterruptedDownload(item)) return 2
      return 3
    }
    const rankDelta = rank(a) - rank(b)
    return rankDelta !== 0 ? rankDelta : b.startedAt - a.startedAt
  })
}

export function getVisibleTrayDownloads(
  downloads: DownloadRecord[],
  now = Date.now(),
  limit = 5,
): DownloadRecord[] {
  return [...downloads]
    .filter((item) => {
      if (isDownloadAwaitingTargetConfirmation(item)) return false
      if (isActiveDownload(item)) return true
      if (isResumableInterruptedDownload(item)) return true
      return now - getDownloadRecentTime(item) <= DOWNLOADS_TRAY_RECENCY_MS
    })
    .sort((a, b) => {
      const rank = (item: DownloadRecord) => {
        if (item.state === 'active') return 0
        if (item.state === 'paused') return 1
        if (isResumableInterruptedDownload(item)) return 2
        return 3
      }
      const rankDelta = rank(a) - rank(b)
      if (rankDelta !== 0) return rankDelta
      const recentDelta = getDownloadRecentTime(b) - getDownloadRecentTime(a)
      if (recentDelta !== 0) return recentDelta
      return getDownloadTerminalTime(b) - getDownloadTerminalTime(a)
    })
    .slice(0, limit)
}

export function getActiveTrayDownload(downloads: DownloadRecord[]): DownloadRecord | null {
  return downloads.find((item) => (
    isActiveDownload(item) && !isDownloadAwaitingTargetConfirmation(item)
  )) ?? null
}

export function shouldShowDownloadsButton(
  downloads: DownloadRecord[],
  now = Date.now(),
): boolean {
  return getVisibleTrayDownloads(downloads, now, 1).length > 0
}
