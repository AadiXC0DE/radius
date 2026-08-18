const VIDEO_THUMBNAIL_MAX_EDGE_PX = 320
const VIDEO_THUMBNAIL_TIMEOUT_MS = 5_000

/**
 * Capture an early still from a browser File without copying the full video.
 * The returned JPEG is intentionally small enough to persist with attachment
 * metadata and reuse when a queued composer item is restored.
 */
export function createVideoThumbnailDataUrl(file: Blob): Promise<string | null> {
  if (
    typeof document === 'undefined'
    || typeof URL === 'undefined'
    || typeof URL.createObjectURL !== 'function'
  ) {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file)
    const video = document.createElement('video')
    let settled = false

    const finish = (thumbnail: string | null) => {
      if (settled) return
      settled = true
      globalThis.clearTimeout(timeoutId)
      video.onloadedmetadata = null
      video.onloadeddata = null
      video.onseeked = null
      video.onerror = null
      video.pause()
      video.removeAttribute('src')
      video.load()
      URL.revokeObjectURL(objectUrl)
      resolve(thumbnail)
    }

    const capture = () => {
      if (!video.videoWidth || !video.videoHeight) return
      const scale = Math.min(
        1,
        VIDEO_THUMBNAIL_MAX_EDGE_PX / Math.max(video.videoWidth, video.videoHeight),
      )
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(video.videoWidth * scale))
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale))
      const context = canvas.getContext('2d')
      if (!context) {
        finish(null)
        return
      }
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height)
        finish(canvas.toDataURL('image/jpeg', 0.78))
      } catch {
        finish(null)
      }
    }

    const timeoutId = globalThis.setTimeout(() => finish(null), VIDEO_THUMBNAIL_TIMEOUT_MS)
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0
      const targetTime = duration > 0 ? Math.min(0.1, duration / 2) : 0
      if (targetTime <= 0) return
      try {
        video.currentTime = targetTime
      } catch {
        // loadeddata will capture the initial frame when seeking is unavailable.
      }
    }
    video.onloadeddata = capture
    video.onseeked = capture
    video.onerror = () => finish(null)
    video.src = objectUrl
    video.load()
  })
}
