import { useEffect, useMemo, useState } from 'react'

import {
  getActiveTrayDownload,
  getSortedDownloads,
  getVisibleTrayDownloads,
  shouldShowDownloadsButton,
} from '@shared/downloads/visibility'
import {
  DOWNLOADS_COMPLETION_SHIMMER_MS,
  updateMinimumDownloadProgress,
  type MinimumDownloadProgress,
} from '../minimum-download-progress'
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
  const [minimumProgress, setMinimumProgress] = useState<MinimumDownloadProgress | null>(null)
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
      const observedAt = Date.now()
      setDownloadsById((prev) => ({ ...prev, [payload.id]: payload }))
      setMinimumProgress((prev) => updateMinimumDownloadProgress(prev, payload, observedAt))
      setNow(observedAt)
    })
    const unsubscribeRemoved = downloadsApi.onDownloadRemoved(({ id }) => {
      if (!id) return
      setDownloadsById((prev) => {
        const next = { ...prev }
        delete next[id]
        return next
      })
      setMinimumProgress((prev) => prev?.downloadId === id ? null : prev)
      setNow(Date.now())
    })
    const unsubscribeEvent = typeof downloadsApi.onDownloadEvent === 'function'
      ? downloadsApi.onDownloadEvent((event) => {
        const snapshot = event.snapshot
        if (snapshot?.id) {
          const observedAt = Date.now()
          setDownloadsById((prev) => ({ ...prev, [snapshot.id]: snapshot }))
          setMinimumProgress((prev) => updateMinimumDownloadProgress(prev, snapshot, observedAt))
          setNow(observedAt)
          return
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
    const deadline = minimumProgress?.completionDeadline
    if (deadline === null || deadline === undefined) return

    const downloadId = minimumProgress.downloadId
    const completionStartedAt = minimumProgress.completionStartedAt ?? deadline
    const shimmerStartedAt = Math.max(deadline, completionStartedAt)
    const shimmerDeadline = shimmerStartedAt + DOWNLOADS_COMPLETION_SHIMMER_MS
    const progressTimeoutId = deadline > now
      ? window.setTimeout(() => {
          setNow(Date.now())
        }, Math.max(0, deadline - Date.now()))
      : null
    const cleanupTimeoutId = window.setTimeout(() => {
      setMinimumProgress((prev) => {
        if (prev?.downloadId !== downloadId || prev.completionDeadline !== deadline) return prev
        return null
      })
      setNow(Date.now())
    }, Math.max(0, shimmerDeadline - Date.now()))

    return () => {
      if (progressTimeoutId !== null) window.clearTimeout(progressTimeoutId)
      window.clearTimeout(cleanupTimeoutId)
    }
  }, [minimumProgress, now])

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

  const isDownloadProgressCompleting = activeDownload === null &&
    minimumProgress !== null &&
    minimumProgress.completionStartedAt !== null &&
    minimumProgress.completionDeadline !== null &&
    minimumProgress.completionDeadline > now
  const showDownloadProgress = activeDownload !== null || isDownloadProgressCompleting
  const downloadProgress = activeDownload
    ? activeDownloadProgress
    : minimumProgress?.completionStartProgress ?? 0
  const downloadProgressCompletionMs = isDownloadProgressCompleting
    ? Math.max(0, (minimumProgress?.completionDeadline ?? now) - now)
    : 0
  const downloadIconShimmerStartedAt = minimumProgress?.completionDeadline ?? null
  const isDownloadIconShimmering = activeDownload === null &&
    downloadIconShimmerStartedAt !== null &&
    downloadIconShimmerStartedAt <= now &&
    downloadIconShimmerStartedAt + DOWNLOADS_COMPLETION_SHIMMER_MS > now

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
    showDownloadProgress,
    downloadProgress,
    isDownloadProgressCompleting,
    downloadProgressCompletionMs,
    isDownloadIconShimmering,
    clearDownloads,
    removeDownload,
  }
}
