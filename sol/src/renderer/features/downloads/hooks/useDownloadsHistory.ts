import { useEffect, useMemo, useState } from 'react'

import type { DownloadRecord } from '../types'

type DownloadsApi = typeof window.browserShell.downloads

function isActiveDownload(item: DownloadRecord): boolean {
  if (item.status !== 'progressing' && item.status !== 'paused') return false
  return item.totalBytes <= 0 || item.receivedBytes < item.totalBytes
}

function toDownloadsMap(items: DownloadRecord[]): Record<string, DownloadRecord> {
  const next: Record<string, DownloadRecord> = {}
  for (const item of items) next[item.id] = item
  return next
}

export function getVisibleTrayDownloads(
  downloadsById: Record<string, DownloadRecord>,
  sessionVisibleIds: Set<string>,
): DownloadRecord[] {
  return Object.values(downloadsById)
    .filter((item) => sessionVisibleIds.has(item.id) || isActiveDownload(item))
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 5)
}

export function getActiveTrayDownload(downloads: DownloadRecord[]): DownloadRecord | null {
  return downloads.find(isActiveDownload) ?? null
}

export function useDownloadsHistory(downloadsApi: DownloadsApi | null = window.browserShell.downloads) {
  const [downloadsById, setDownloadsById] = useState<Record<string, DownloadRecord>>({})
  const [sessionVisibleIds, setSessionVisibleIds] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    if (!downloadsApi) return
    let cancelled = false

    const syncDownloads = async () => {
      const items = await downloadsApi.list()
      if (cancelled) return
      setDownloadsById(toDownloadsMap(items))
      setSessionVisibleIds((prev) => {
        const next = new Set(prev)
        for (const item of items) {
          if (isActiveDownload(item)) {
            next.add(item.id)
          }
        }
        return next
      })
    }

    void syncDownloads()

    return () => {
      cancelled = true
    }
  }, [downloadsApi])

  useEffect(() => {
    if (!downloadsApi) return
    return downloadsApi.onDownloadUpdated((payload) => {
      if (!payload || typeof payload.id !== 'string') return
      setSessionVisibleIds((prev) => new Set(prev).add(payload.id))
      setDownloadsById((prev) => ({ ...prev, [payload.id]: payload }))
    })
  }, [downloadsApi])

  const recentDownloads = useMemo(
    () => getVisibleTrayDownloads(downloadsById, sessionVisibleIds),
    [downloadsById, sessionVisibleIds],
  )

  const activeDownload = useMemo(
    () => getActiveTrayDownload(recentDownloads),
    [recentDownloads],
  )

  useEffect(() => {
    if (!downloadsApi || !activeDownload) return

    let cancelled = false
    const intervalId = window.setInterval(async () => {
      const items = await downloadsApi.list()
      if (cancelled) return
      setDownloadsById(toDownloadsMap(items))
    }, 700)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [activeDownload, downloadsApi])

  const activeDownloadProgress = useMemo(() => {
    if (!activeDownload) return 0
    if (activeDownload.totalBytes > 0) {
      return Math.max(0.1, Math.min(1, activeDownload.receivedBytes / activeDownload.totalBytes))
    }
    return 0.18
  }, [activeDownload])

  const clearDownloads = () => {
    void downloadsApi?.clear().then(() => {
      setDownloadsById({})
      setSessionVisibleIds(new Set())
    })
  }

  const removeDownload = (id: string) => {
    void downloadsApi?.remove(id).then(({ success }) => {
      if (!success) return
      setDownloadsById((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setSessionVisibleIds((prev) => {
        const next = new Set(prev)
        next.delete(id)
        return next
      })
    })
  }

  return {
    downloads: Object.values(downloadsById).sort((a, b) => b.startedAt - a.startedAt),
    recentDownloads,
    hasActiveDownload: activeDownload !== null,
    activeDownloadProgress,
    clearDownloads,
    removeDownload,
  }
}
