import type { DownloadRecord } from './types'

export const DOWNLOADS_TRAY_RECENCY_MS = 24 * 60 * 60 * 1000
export const DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS = 60 * 60 * 1000

export function isActiveDownload(item: DownloadRecord): boolean {
  return item.state === 'active' || item.state === 'paused'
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
  return [...downloads].sort((a, b) => b.startedAt - a.startedAt)
}

export function getVisibleTrayDownloads(
  downloads: DownloadRecord[],
  now = Date.now(),
  limit = 5,
): DownloadRecord[] {
  return [...downloads]
    .filter((item) => {
      if (isActiveDownload(item)) return true
      return now - getDownloadRecentTime(item) <= DOWNLOADS_TRAY_RECENCY_MS
    })
    .sort((a, b) => {
      const aActive = isActiveDownload(a)
      const bActive = isActiveDownload(b)
      if (aActive !== bActive) return aActive ? -1 : 1
      const recentDelta = getDownloadRecentTime(b) - getDownloadRecentTime(a)
      if (recentDelta !== 0) return recentDelta
      return getDownloadTerminalTime(b) - getDownloadTerminalTime(a)
    })
    .slice(0, limit)
}

export function getActiveTrayDownload(downloads: DownloadRecord[]): DownloadRecord | null {
  return downloads.find(isActiveDownload) ?? null
}

export function shouldShowDownloadsButton(
  downloads: DownloadRecord[],
  now = Date.now(),
): boolean {
  if (downloads.some(isActiveDownload)) return true
  return downloads.some((item) =>
    item.state === 'completed' &&
    now - getDownloadRecentTime(item) <= DOWNLOADS_BUTTON_COMPLETED_AFFORDANCE_MS,
  )
}
