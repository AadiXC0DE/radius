import { PanelsTopLeft } from 'lucide-react'
import { useRenderableFavicon } from '@renderer/shared/hooks/use-renderable-favicon'
import { isRadiusInternalPageFavicon } from '@renderer/features/tabs/lib/chat-page-favicon'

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
  const isRadiusFavicon = isRadiusInternalPageFavicon(faviconSrc)

  if (!faviconSrc) {
    return <PanelsTopLeft className={fallbackClassName} />
  }

  return (
    <img
      src={faviconSrc}
      alt=""
      className={imageClassName}
      data-radius-internal-favicon={isRadiusFavicon ? 'true' : undefined}
      onError={handleFaviconError}
    />
  )
}
