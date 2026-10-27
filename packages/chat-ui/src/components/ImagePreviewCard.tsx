'use client'

import * as React from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Video } from 'lucide-react'

import { AttachmentCard } from './AttachmentCard'
import { ImagePreviewModal } from './ImagePreviewModal'

type ImagePreviewCardProps = {
  src: string
  alt?: string
  mediaKind?: 'image' | 'video'
  mediaSrc?: string
  onRemove?: () => void
  warningText?: string
}

type AttachmentMediaThumbnailProps = {
  src: string
  alt?: string
  mediaKind?: 'image' | 'video'
  warningText?: string
}

export function AttachmentMediaThumbnail({
  src,
  alt = '',
  mediaKind = 'image',
  warningText,
}: AttachmentMediaThumbnailProps) {
  const isVideo = mediaKind === 'video'

  return (
    <span className="relative block h-full w-full">
      <img src={src} alt={alt} className="h-full w-full rounded-xl object-cover" draggable={false} />
      {isVideo && !warningText ? (
        <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/15" aria-hidden="true">
          <span className="flex size-5 items-center justify-center rounded-full bg-black/65 text-white shadow-sm ring-1 ring-white/25">
            <Video className="size-3" strokeWidth={2.2} />
          </span>
        </span>
      ) : null}
      {warningText ? (
        <span className="absolute inset-0 flex items-center justify-center rounded-xl bg-neutral-600/70">
          <AlertTriangle className="h-4 w-4 text-white" />
        </span>
      ) : null}
    </span>
  )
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
      <AttachmentCard
        title={displayTitle}
        subtitle={displaySubtitle}
        subtitleAttribute={displaySubtitle}
        subtitleClassName={warningText ? 'text-amber-600 dark:text-amber-400' : undefined}
        leading={(
          <button
            type="button"
            ref={imageRef}
            className="relative flex h-full w-full cursor-pointer items-center justify-center rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500"
            onClick={() => setIsModalOpen(true)}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            aria-label={`Preview ${displayTitle}`}
            title={warningText ?? displayTitle}
          >
            <AttachmentMediaThumbnail
              src={src}
              alt={alt}
              mediaKind={mediaKind}
              warningText={warningText}
            />
          </button>
        )}
        onRemove={onRemove}
      />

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
