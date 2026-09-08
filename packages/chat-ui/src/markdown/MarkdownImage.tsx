import * as React from 'react'

import { useToolHostContext } from '../tools/ToolHostContext'
import { ImagePreviewModal } from '../components/ImagePreviewModal'

function positiveImageDimension(value: unknown): number | null {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null
}

export function MarkdownImage({
  src,
  alt,
  width,
  height,
  onLoad,
  node: _node,
  ...rest
}: React.ComponentProps<'img'> & { node?: unknown }) {
  const { resolveMarkdownImageSrc } = useToolHostContext()
  const source = typeof src === 'string' ? src : undefined
  const [previewSource, setPreviewSource] = React.useState<string | null>(null)
  const [naturalSize, setNaturalSize] = React.useState<{
    source: string
    width: number
    height: number
  } | null>(null)
  const [resolved, setResolved] = React.useState<{
    source: string
    resolver: typeof resolveMarkdownImageSrc
    url: string | null
  } | null>(null)

  React.useEffect(() => {
    if (!source || !resolveMarkdownImageSrc) return
    let cancelled = false
    void Promise.resolve()
      .then(() => resolveMarkdownImageSrc(source))
      .catch(() => null)
      .then((url) => {
        if (!cancelled) setResolved({ source, resolver: resolveMarkdownImageSrc, url })
      })
    return () => { cancelled = true }
  }, [source, resolveMarkdownImageSrc])

  const resolvedSource = !resolveMarkdownImageSrc
    ? source
    : resolved?.source === source && resolved?.resolver === resolveMarkdownImageSrc
      ? resolved.url ?? undefined
      : undefined
  const loadedSize = naturalSize?.source === resolvedSource ? naturalSize : null
  const intrinsicWidth = loadedSize?.width ?? positiveImageDimension(width)
  const intrinsicHeight = loadedSize?.height ?? positiveImageDimension(height)
  const hasIntrinsicSize = intrinsicWidth !== null && intrinsicHeight !== null
  const aspectRatio = hasIntrinsicSize ? intrinsicWidth / intrinsicHeight : 16 / 9
  const maxRenderedWidth = hasIntrinsicSize ? Math.min(intrinsicWidth, 300, 300 * aspectRatio) : 300

  return (
    <>
      <button
        type="button"
        className="my-2 ml-0 mr-auto block max-h-[300px] max-w-full cursor-zoom-in overflow-hidden rounded-[8px] border-0 bg-transparent p-0 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-default"
        style={{
          aspectRatio,
          width: maxRenderedWidth,
        }}
        disabled={!resolvedSource}
        aria-label={`Enlarge ${alt || 'image'}`}
        aria-haspopup="dialog"
        title="Click to enlarge"
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (resolvedSource) setPreviewSource(resolvedSource)
        }}
      >
        <img
          {...rest}
          key={resolvedSource}
          src={resolvedSource}
          alt={alt}
          width={intrinsicWidth ?? undefined}
          height={intrinsicHeight ?? undefined}
          className="block h-auto w-full rounded-[8px]"
          loading="lazy"
          decoding="async"
          onLoad={(event) => {
            const image = event.currentTarget
            if (resolvedSource && image.naturalWidth > 0 && image.naturalHeight > 0) {
              setNaturalSize({ source: resolvedSource, width: image.naturalWidth, height: image.naturalHeight })
            }
            onLoad?.(event)
          }}
        />
      </button>
      <ImagePreviewModal
        open={Boolean(previewSource && previewSource === resolvedSource)}
        src={previewSource ?? ''}
        alt={alt || 'Image preview'}
        onClose={() => setPreviewSource(null)}
      />
    </>
  )
}
