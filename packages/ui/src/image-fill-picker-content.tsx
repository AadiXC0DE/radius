import * as React from 'react'
import { Upload } from 'lucide-react'

import type { FillType } from './color-picker.types'

interface ImageFillPickerContentProps {
  imageUrl?: string
  onFillTypeChange?: (fillType: FillType) => void
  onImageUrlChange?: (url: string) => void
  headerControls?: React.ReactNode
  children?: React.ReactNode
}

const CHECKERBOARD_SQUARES = 26
const CHECKERBOARD_LIGHT = '#ffffff'
const CHECKERBOARD_DARK = '#f0f0f0'

function buildCheckerboardBg(containerWidth: number): string {
  const squareSize = containerWidth / CHECKERBOARD_SQUARES
  const tileSize = squareSize * 2
  return `repeating-conic-gradient(${CHECKERBOARD_LIGHT} 0% 25%, ${CHECKERBOARD_DARK} 0% 50%) 0 0 / ${tileSize}px ${tileSize}px`
}

const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml'

export function ImageFillPickerContent({ imageUrl, onFillTypeChange, onImageUrlChange, headerControls, children }: ImageFillPickerContentProps) {
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const viewportRef = React.useRef<HTMLDivElement>(null)
  const [checkerboardBg, setCheckerboardBg] = React.useState(() => buildCheckerboardBg(217))

  React.useEffect(() => {
    if (!viewportRef.current) return
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width
      if (width > 0) {
        setCheckerboardBg(buildCheckerboardBg(width))
      }
    })
    observer.observe(viewportRef.current)
    return () => observer.disconnect()
  }, [])

  const handleUploadClick = React.useCallback(() => {
    if (onImageUrlChange) {
      fileInputRef.current?.click()
    } else {
      onFillTypeChange?.('image')
    }
  }, [onFillTypeChange, onImageUrlChange])

  const handleFileChange = React.useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file || !onImageUrlChange) return

    const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB
    if (file.size > MAX_FILE_SIZE_BYTES) {
      console.warn(`[ImageFillPicker] File too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Max allowed: 10 MB.`)
      if (fileInputRef.current) fileInputRef.current.value = ''
      return
    }

    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = reader.result as string
      onImageUrlChange(dataUrl)
    }
    reader.onerror = () => {
      console.warn('[ImageFillPicker] Failed to read file:', reader.error)
    }
    reader.readAsDataURL(file)

    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }, [onImageUrlChange])

  const hasImage = Boolean(imageUrl)

  return (
    <div className="flex flex-col gap-3 px-3 pb-3">
      <input
        ref={fileInputRef}
        type="file"
        accept={ACCEPTED_IMAGE_TYPES}
        className="hidden"
        onChange={handleFileChange}
      />
      {headerControls}
      <div
        ref={viewportRef}
        className="group/preview relative flex aspect-square flex-col items-center justify-center gap-3 overflow-hidden rounded border border-black/8"
        style={{ background: checkerboardBg }}
      >
        {hasImage ? (
          <div
            className="absolute inset-0 bg-contain bg-center bg-no-repeat"
            style={{ backgroundImage: `url(${imageUrl})` }}
          />
        ) : null}

        <div className={hasImage
          ? 'absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity duration-200 group-hover/preview:opacity-100'
          : 'relative z-[1] flex items-center justify-center'
        }>
          <button
            type="button"
            onClick={handleUploadClick}
            className="flex items-center gap-2 rounded-md bg-[#0D99FF] px-5 py-2 text-[12px] font-medium text-white shadow-md transition-colors hover:bg-[#0B85E0] active:bg-[#0A75C8]"
          >
            <Upload className="size-4" strokeWidth={2} />
            {hasImage ? 'Replace image' : 'Upload from computer'}
          </button>
        </div>
      </div>
      {children}
    </div>
  )
}
