import * as React from 'react'

const HIDDEN_SCROLLBAR_CLASS =
  '[scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden'

export interface BoundedStreamViewProps {
  /** Whether the stream is currently active (controls auto-scroll) */
  active: boolean
  /** Maximum height in pixels before content scrolls (default: 200) */
  maxHeight?: number
  /** Size of the top/bottom fade gradient as a percentage (default: 8) */
  fadePercent?: number
  /** Which edges should receive the overflow fade (default: both) */
  fadeEdges?: 'both' | 'top' | 'bottom' | 'none'
  /** Additional class names for the scroll container */
  className?: string
  children: React.ReactNode
}

/**
 * A height-bounded scrollable container with top and bottom gradient fades.
 *
 * During active streaming, content auto-scrolls to the bottom so the user
 * always sees the latest activity. When the stream finishes and the parent
 * collapses this view, the visual jump is bounded to at most `maxHeight`
 * pixels instead of whatever arbitrary height the content had grown to.
 *
 * The CSS mask-image gradients are background-agnostic (work in both light
 * and dark mode) because they fade content to transparent rather than to a
 * specific background color.
 */
export function BoundedStreamView({
  active,
  maxHeight = 200,
  fadePercent = 8,
  fadeEdges = 'both',
  className,
  children,
}: BoundedStreamViewProps) {
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const [isOverflowing, setIsOverflowing] = React.useState(false)

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return

    const checkOverflow = () => setIsOverflowing(el.scrollHeight > el.clientHeight)
    checkOverflow()

    const ro = new ResizeObserver(checkOverflow)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  React.useEffect(() => {
    if (!active || !scrollRef.current) return

    const el = scrollRef.current

    const scrollToBottom = () => {
      el.scrollTop = el.scrollHeight
    }

    scrollToBottom()

    const observer = new MutationObserver(() => {
      requestAnimationFrame(() => {
        scrollToBottom()
        setIsOverflowing(el.scrollHeight > el.clientHeight)
      })
    })

    observer.observe(el, {
      childList: true,
      subtree: true,
      characterData: true,
    })

    return () => observer.disconnect()
  }, [active])

  const maskImage = isOverflowing && fadeEdges !== 'none'
    ? getMaskImage(fadeEdges, fadePercent)
    : undefined

  return (
    <div
      ref={scrollRef}
      className={className ? `${HIDDEN_SCROLLBAR_CLASS} ${className}` : HIDDEN_SCROLLBAR_CLASS}
      style={{
        maxHeight,
        overflowY: 'auto',
        overflowX: 'hidden',
        scrollbarWidth: 'none',
        msOverflowStyle: 'none',
        maskImage,
        WebkitMaskImage: maskImage,
      }}
    >
      {children}
    </div>
  )
}

function getMaskImage(fadeEdges: NonNullable<BoundedStreamViewProps['fadeEdges']>, fadePercent: number): string {
  if (fadeEdges === 'top') {
    return `linear-gradient(to bottom, transparent 0%, black ${fadePercent}%, black 100%)`
  }
  if (fadeEdges === 'bottom') {
    return `linear-gradient(to bottom, black 0%, black ${100 - fadePercent}%, transparent 100%)`
  }
  return `linear-gradient(to bottom, transparent 0%, black ${fadePercent}%, black ${100 - fadePercent}%, transparent 100%)`
}
