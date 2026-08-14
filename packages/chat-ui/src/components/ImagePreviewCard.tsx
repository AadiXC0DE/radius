'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Video, X } from 'lucide-react'

import { ImagePreviewModal } from './ImagePreviewModal'

type ImagePreviewCardProps = {
  src: string
  alt?: string
  mediaKind?: 'image' | 'video'
  mediaSrc?: string
  onRemove?: () => void
  warningText?: string
}

export function ImagePreviewCard({
  src,
  alt = 'Image attachment preview',
  mediaKind = 'image',
  mediaSrc,
  onRemove,
  warningText,
}: ImagePreviewCardProps) {
  const [isModalOpen, setIsModalOpen] = React.useState(false)
  const [showTooltip, setShowTooltip] = React.useState(false)
  const [tooltipPos, setTooltipPos] = React.useState<{ top: number; left: number } | null>(null)
  const imageRef = React.useRef<HTMLButtonElement>(null)
  const hoverTimeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const displayTitle = alt && alt !== 'Image attachment preview' ? alt : 'Screenshot'
  const isVideo = mediaKind === 'video'
  const displaySubtitle = warningText
    ? `${isVideo ? 'Video' : 'Image'} attachment unavailable for current model`
    : `${isVideo ? 'Video' : 'Image'} attachment`

  const handleMouseEnter = () => {
    if (!warningText) return
    hoverTimeoutRef.current = setTimeout(() => {
      setShowTooltip(true)
    }, 200)
  }

  const handleMouseLeave = () => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current)
      hoverTimeoutRef.current = null
    }
    setShowTooltip(false)
  }

  React.useLayoutEffect(() => {
    if (!showTooltip || !imageRef.current) {
      setTooltipPos(null)
      return
    }

    const rect = imageRef.current.getBoundingClientRect()
    setTooltipPos({
      top: rect.bottom + 4,
      left: rect.left + 8,
    })
  }, [showTooltip])

  React.useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) {
        clearTimeout(hoverTimeoutRef.current)
      }
    }
  }, [])

  return (
    <>
      <div
        className="group/reference relative flex max-w-[220px] shrink-0 items-center gap-3 rounded-2xl bg-neutral-100 px-3 py-2 text-left shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-neutral-800 dark:shadow-[0_1px_2px_rgba(0,0,0,0.22)]"
      >
        <button
          type="button"
          ref={imageRef}
          className="relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center overflow-visible rounded-xl bg-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-900"
          onClick={() => setIsModalOpen(true)}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={handleMouseLeave}
          aria-label={`Preview ${displayTitle}`}
        >
          <img src={src} alt={alt} className="h-full w-full rounded-xl object-cover" draggable={false} />
          {isVideo && !warningText ? (
            <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/15" aria-hidden="true">
              <span className="flex size-5 items-center justify-center rounded-full bg-black/65 text-white shadow-sm ring-1 ring-white/25">
                <Video className="size-3" strokeWidth={2.2} />
              </span>
            </span>
          ) : null}
          {warningText ? (
            <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-neutral-600/70">
              <AlertTriangle className="h-4 w-4 text-white" />
            </div>
          ) : null}
        </button>

        <div className="min-w-0 flex-1">
          <div className="truncate text-[15px] font-medium text-neutral-900 dark:text-neutral-100" title={displayTitle}>
            {displayTitle}
          </div>
          <div
            className={`truncate text-sm ${warningText ? 'text-amber-600 dark:text-amber-400' : 'text-neutral-500 dark:text-neutral-400'}`}
            title={displaySubtitle}
          >
            {displaySubtitle}
          </div>
        </div>

        {showTooltip && tooltipPos && warningText
          ? createPortal(
              <div
                className="pointer-events-none fixed z-[9999] max-w-[200px] border border-black/10 bg-[#e8e8e8]/90 px-1.5 py-0.5 text-[11px] text-black shadow-sm backdrop-blur-[1px] dark:border-white/10 dark:bg-[#2d2d2d]/90 dark:text-white"
                style={{ top: tooltipPos.top, left: tooltipPos.left }}
              >
                {warningText}
              </div>,
              document.body,
            )
          : null}

        {onRemove ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onRemove()
            }}
            aria-label="Remove attachment"
            className="absolute -right-1 -top-1 inline-flex h-4 w-4 scale-95 items-center justify-center rounded-full bg-neutral-300/95 text-neutral-600 opacity-0 shadow-sm transition-[opacity,transform,color,background-color] group-hover/reference:scale-100 group-hover/reference:opacity-100 group-focus-within/reference:scale-100 group-focus-within/reference:opacity-100 hover:bg-neutral-300 hover:text-neutral-700 focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:bg-neutral-800/95 dark:text-neutral-200 dark:hover:bg-neutral-700"
          >
            <X className="h-3 w-3" strokeWidth={2.5} />
          </button>
        ) : null}
      </div>

      <ImagePreviewModal
        open={isModalOpen}
        src={src}
        alt={alt}
        mediaKind={mediaKind}
        mediaSrc={mediaSrc}
        onClose={() => setIsModalOpen(false)}
      />
    </>
  )
}
