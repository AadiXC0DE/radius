import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import {
  RendererDownloadsPresentationService,
  rendererDownloadsPresentationService,
  type RendererDownloadsApi,
} from '../renderer-downloads-presentation-service'

type DownloadsApi = typeof window.browserShell.downloads

export function useDownloadsHistory(downloadsApi: DownloadsApi | null = window.browserShell.downloads) {
  const service = useMemo(() => (
    downloadsApi === window.browserShell.downloads
      ? rendererDownloadsPresentationService
      : new RendererDownloadsPresentationService(downloadsApi as RendererDownloadsApi | null)
  ), [downloadsApi])
  const ownerRef = useRef<object | null>(null)
  if (ownerRef.current === null) ownerRef.current = {}

  useEffect(() => {
    const owner = ownerRef.current
    if (!owner) return
    service.retain(owner)
    return () => service.release(owner)
  }, [service])

  const snapshot = useSyncExternalStore(
    service.subscribe,
    service.getSnapshot,
    service.getSnapshot,
  )

  return {
    ...snapshot,
    clearDownloads: service.clearDownloads,
    removeDownload: service.removeDownload,
  }
}
