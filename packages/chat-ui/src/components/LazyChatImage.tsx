import * as React from 'react'

/**
 * Lazily-mounted chat image.
 *
 * Tool-result screenshots are large base64 data URIs. A mounted `<img>` whose
 * `src` is such a URI forces the browser to keep a *decoded* bitmap resident
 * (hundreds of KB–MB each), and a long transcript can hold a dozen+ at once —
 * a primary driver of the renderer's V8 memory-cage exhaustion crash.
 *
 * This component only mounts the real `<img>` while it is at/near the viewport
 * (via IntersectionObserver). Once it scrolls far away the `<img>` is unmounted
 * and replaced by a same-size placeholder, letting the browser release the
 * decoded bitmap. The image's measured size is reserved so unmount/remount does
 * not shift the surrounding layout. The full data URI is never sent to the
 * model and lives in the DOM only while the image is on/near screen.
 */
export interface LazyChatImageProps {
  /** Image source (typically a `data:` URI). */
  src: string
  alt?: string
  /** className applied to both the real `<img>` and the placeholder. */
  className?: string
  onClick?: () => void
  /**
   * Distance (px) outside the viewport within which the image is kept mounted.
   * Generous by default so scrolling rarely reveals an un-decoded placeholder.
   */
  rootMarginPx?: number
  /** Reserved height (px) before the image has been measured at least once. */
  fallbackHeightPx?: number
}

export const LazyChatImage: React.FC<LazyChatImageProps> = ({
  src,
  alt,
  className,
  onClick,
  rootMarginPx = 800,
  fallbackHeightPx = 256,
}) => {
  const wrapperRef = React.useRef<HTMLDivElement | null>(null)
  const [isNear, setIsNear] = React.useState(false)
  const [measured, setMeasured] = React.useState<{ width: number; height: number } | null>(null)

  React.useEffect(() => {
    const element = wrapperRef.current
    if (!element) return undefined
    if (typeof IntersectionObserver === 'undefined') {
      setIsNear(true)
      return undefined
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) setIsNear(entry.isIntersecting)
      },
      { rootMargin: `${rootMarginPx}px 0px ${rootMarginPx}px 0px` },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [rootMarginPx])

  const handleLoad = React.useCallback((event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget
    const width = image.clientWidth || image.naturalWidth
    const height = image.clientHeight || image.naturalHeight
    if (height <= 0) return
    setMeasured((prev) =>
      prev && prev.height === height && prev.width === width ? prev : { width, height },
    )
  }, [])

  // Reserve the space the image occupied so the layout (and the scroll anchor)
  // stays stable when the bitmap is unmounted off-screen.
  const reservedHeight = measured?.height ?? fallbackHeightPx
  const reservedStyle: React.CSSProperties = {
    height: reservedHeight,
    ...(measured ? { width: measured.width } : {}),
  }

  return (
    <div ref={wrapperRef} style={!isNear ? { minHeight: reservedHeight } : undefined}>
      {isNear ? (
        <img
          src={src}
          alt={alt}
          className={className}
          decoding="async"
          loading="lazy"
          onClick={onClick}
          onLoad={handleLoad}
        />
      ) : (
        <div
          aria-hidden="true"
          className={className}
          style={{
            ...reservedStyle,
            // Faint frame so an off-screen-unmounted screenshot still reads as
            // "an image goes here" rather than a layout gap.
            background: 'var(--chat-canvas, rgba(127,127,127,0.06))',
          }}
        />
      )}
    </div>
  )
}
