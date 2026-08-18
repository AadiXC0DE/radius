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
  const faviconSrc = renderableSrc && failedSrc !== renderableSrc ? renderableSrc : undefined

  useEffect(() => {
    setFailedSrc(null)
    if (!rawFavicon) return
    void ensureFaviconDataUri(rawFavicon, preferredPixelSize)
  }, [preferredPixelSize, rawFavicon])

  const handleFaviconError = useCallback(() => {
    if (renderableSrc) setFailedSrc(renderableSrc)
  }, [renderableSrc])

  return { faviconSrc, handleFaviconError }
}
