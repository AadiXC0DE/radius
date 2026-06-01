import { useCallback, useEffect, useState } from 'react'
import { getRenderableFaviconSrc } from '@renderer/shared/lib/favicon-cache'

export function useRenderableFavicon(rawFavicon: string | undefined | null): {
  faviconSrc: string | undefined
  handleFaviconError: () => void
} {
  const renderableSrc = getRenderableFaviconSrc(rawFavicon)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const faviconSrc = renderableSrc && failedSrc !== renderableSrc ? renderableSrc : undefined

  useEffect(() => {
    if (!rawFavicon) setFailedSrc(null)
  }, [rawFavicon])

  const handleFaviconError = useCallback(() => {
    if (renderableSrc) setFailedSrc(renderableSrc)
  }, [renderableSrc])

  return { faviconSrc, handleFaviconError }
}
