import { useEffect, useMemo, useState } from 'react'

import {
  getActiveTrayDownload,
  getSortedDownloads,
  getVisibleTrayDownloads,
  shouldShowDownloadsButton,
} from '@shared/downloads/visibility'
import type { DownloadRecord } from '../types'

type DownloadsApi = typeof window.browserShell.downloads

function toDownloadsMap(items: DownloadRecord[]): Record<string, DownloadRecord> {
  const next: Record<string, DownloadRecord> = {}
  for (const item of items) next[item.id] = item
  return next
}

export { getActiveTrayDownload, getVisibleTrayDownloads, shouldShowDownloadsButton }

export function useDownloadsHistory(downloadsApi: DownloadsApi | null = window.browserShell.downloads) {
  const [downloadsById, setDownloadsById] = useState<Record<string, DownloadRecord>>({})
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!downloadsApi) return
    let cancelled = false

    const syncDownloads = async () => {
      const items = await downloadsApi.list()
      if (cancelled) return
      setDownloadsById(toDownloadsMap(items))
      setNow(Date.now())
    }

    void syncDownloads()

    return () => {
      cancelled = true
    }
  }, [downloadsApi])

  useEffect(() => {
    if (!downloadsApi) return
    const unsubscribeUpdated = downloadsApi.onDownloadUpdated((payload) => {
      if (!payload || typeof payload.id !== 'string') return
      setDownloadsById((prev) => ({ ...prev, [payload.id]: payload }))
      setNow(Date.now())
    })
    const unsubscribeRemoved = downloadsApi.onDownloadRemoved(({ id }) => {
      if (!id) return
      setDownloadsById((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setNow(Date.now())
    })
    const unsubscribeEvent = typeof downloadsApi.onDownloadEvent === 'function'
      ? downloadsApi.onDownloadEvent((event) => {
        const snapshot = event.snapshot
        if (snapshot?.id) {
          setDownloadsById((prev) => ({ ...prev, [snapshot.id]: snapshot }))
        }
        setNow(Date.now())
      })
      : () => {}
    return () => {
      unsubscribeUpdated()
      unsubscribeRemoved()
      unsubscribeEvent()
    }
  }, [downloadsApi])

  const downloads = useMemo(
    () => getSortedDownloads(Object.values(downloadsById)),
    [downloadsById],
  )

  const recentDownloads = useMemo(
    () => getVisibleTrayDownloads(downloads, now),
    [downloads, now],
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
      setNow(Date.now())
    }, 700)

    return () => {
      cancelled = true
      window.clearInterval(intervalId)
    }
  }, [activeDownload, downloadsApi])

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      setNow(Date.now())
    }, 60_000)
    return () => {
      window.clearInterval(intervalId)
    }
  }, [])

  const activeDownloadProgress = useMemo(() => {
    if (!activeDownload) return 0
    if (activeDownload.progress.fraction !== null) {
      return Math.max(0.1, Math.min(1, activeDownload.progress.fraction))
    }
    return 0.18
  }, [activeDownload])

  const clearDownloads = () => {
    void downloadsApi?.clear().then(async () => {
      const items = await downloadsApi.list()
      setDownloadsById(toDownloadsMap(items))
      setNow(Date.now())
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
      setNow(Date.now())
    })
  }

  return {
    downloads,
    recentDownloads,
    hasActiveDownload: activeDownload !== null,
    shouldShowDownloadsButton: shouldShowDownloadsButton(downloads, now),
    activeDownloadProgress,
    clearDownloads,
    removeDownload,
  }
}
