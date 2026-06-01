import { PanelsTopLeft } from 'lucide-react'
import { useRenderableFavicon } from '@renderer/shared/hooks/use-renderable-favicon'

type BrowserShellTabFaviconProps = {
  favicon?: string
  imageClassName?: string
  fallbackClassName?: string
}

export function BrowserShellTabFavicon({
  favicon,
  imageClassName = 'h-4 w-4 rounded-sm',
  fallbackClassName = 'h-4 w-4 text-blue-500',
}: BrowserShellTabFaviconProps) {
  const { faviconSrc, handleFaviconError } = useRenderableFavicon(favicon)

  if (!faviconSrc) {
    return <PanelsTopLeft className={fallbackClassName} />
  }

  return (
    <img
      src={faviconSrc}
      alt=""
      className={imageClassName}
      onError={handleFaviconError}
    />
  )
}
