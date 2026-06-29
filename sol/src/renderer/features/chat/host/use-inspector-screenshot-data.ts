import * as React from 'react'

import { extractMcpResultContent, type ToolHostImage } from '@inspector/chat-ui/tools'

/**
 * Resolve image blob references (filed to disk at ingestion) back to displayable
 * bytes on demand. Only images in mounted (on-screen) tool rows are resolved, so
 * historical screenshots never sit resident in the renderer heap as base64.
 *
 * A small bounded LRU smooths re-fetches when the user scrolls a row back into
 * view (the row unmounts off-screen via item-level culling) while keeping at
 * most a handful of base64 images resident at once.
 */
const MAX_CACHED_BLOBS = 12
const blobCache = new Map<string, ToolHostImage>()

function cacheGet(refId: string): ToolHostImage | undefined {
  const hit = blobCache.get(refId)
  if (hit) {
    blobCache.delete(refId)
    blobCache.set(refId, hit)
  }
  return hit
}

function cacheSet(refId: string, value: ToolHostImage): void {
  blobCache.set(refId, value)
  while (blobCache.size > MAX_CACHED_BLOBS) {
    const oldest = blobCache.keys().next().value
    if (oldest === undefined) break
    blobCache.delete(oldest)
  }
}

export function useInspectorScreenshotData(input: {
  toolName?: string
  result: unknown
  isCompleted: boolean
}): { resultText: string; resultImages: ToolHostImage[] } {
  const refs = React.useMemo(
    () => extractMcpResultContent(input.result).screenshotRefs,
    [input.result],
  )
  const refsKey = refs.join('|')
  const [images, setImages] = React.useState<ToolHostImage[]>([])

  React.useEffect(() => {
    if (refs.length === 0) {
      setImages((prev) => (prev.length === 0 ? prev : []))
      return undefined
    }
    let cancelled = false
    const getChatBlob = window.browserShell?.getChatBlob
    void (async () => {
      const resolved: ToolHostImage[] = []
      for (const refId of refs) {
        const cached = cacheGet(refId)
        if (cached) {
          resolved.push(cached)
          continue
        }
        try {
          const response = getChatBlob ? await getChatBlob({ refId }) : null
          if (response?.ok && response.base64 && response.mimeType) {
            const value: ToolHostImage = { data: response.base64, mimeType: response.mimeType }
            cacheSet(refId, value)
            resolved.push(value)
          }
        } catch {
          // Missing/unreadable blob: skip it rather than render a broken image.
        }
      }
      if (!cancelled) setImages(resolved)
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refsKey])

  return { resultText: '', resultImages: images }
}
