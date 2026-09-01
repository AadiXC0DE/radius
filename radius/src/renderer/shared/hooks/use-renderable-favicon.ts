import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
  ensureFaviconDataUri,
  getFaviconCacheSnapshot,
  getPreferredFaviconPixelSize,
  getRenderableFaviconSrc,
  subscribeFaviconCache,
} from '@renderer/shared/lib/favicon-cache'

export function useRenderableFavicon(rawFavicon: string | undefined | null): {
  faviconSrc: string | undefined
  faviconFailed: boolean
  handleFaviconError: () => void
} {
  useSyncExternalStore(
    subscribeFaviconCache,
    getFaviconCacheSnapshot,
    getFaviconCacheSnapshot,
  )

  const renderableSrc = getRenderableFaviconSrc(rawFavicon)
  const preferredPixelSize = getPreferredFaviconPixelSize()
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const [failedRawFavicon, setFailedRawFavicon] = useState<string | null>(null)
  const faviconSrc = renderableSrc && failedSrc !== renderableSrc ? renderableSrc : undefined

  useEffect(() => {
    setFailedSrc(null)
    setFailedRawFavicon(null)
    if (!rawFavicon) return
    let cancelled = false
    void ensureFaviconDataUri(rawFavicon, preferredPixelSize).then((resolved) => {
      if (!cancelled && !resolved) setFailedRawFavicon(rawFavicon)
    })
    return () => {
      cancelled = true
    }
  }, [preferredPixelSize, rawFavicon])

  const handleFaviconError = useCallback(() => {
    if (renderableSrc) setFailedSrc(renderableSrc)
  }, [renderableSrc])

  const faviconFailed = Boolean(
    (renderableSrc && failedSrc === renderableSrc) ||
    (rawFavicon && failedRawFavicon === rawFavicon && !renderableSrc),
  )

  return { faviconSrc, faviconFailed, handleFaviconError }
}
