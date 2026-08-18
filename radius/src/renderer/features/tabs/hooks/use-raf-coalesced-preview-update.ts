import { useCallback, useEffect, useRef } from 'react'

type PreviewPointer = { x: number; y: number }

type PreviewOptionsWithSnapshot = {
  tabSnapshotDataUrl?: string
}

export function useRafCoalescedPreviewUpdate<Options extends PreviewOptionsWithSnapshot>(
  updatePreview: (
    previewSessionId: string,
    pointer: PreviewPointer,
    options?: Options,
  ) => unknown,
): (
  previewSessionId: string,
  pointer: PreviewPointer,
  options?: Options,
) => void {
  const pendingPreviewUpdateRef = useRef<{
    previewSessionId: string
    pointer: PreviewPointer
    options?: Options
  } | null>(null)
  const previewUpdateRafRef = useRef<number | null>(null)

  const flushPreviewUpdate = useCallback(() => {
    previewUpdateRafRef.current = null
    const pending = pendingPreviewUpdateRef.current
    if (!pending) return
    pendingPreviewUpdateRef.current = null
    void updatePreview(pending.previewSessionId, pending.pointer, pending.options)
  }, [updatePreview])

  const scheduleUpdatePreview = useCallback(
    (
      previewSessionId: string,
      pointer: PreviewPointer,
      options?: Options,
    ) => {
      const previousPending = pendingPreviewUpdateRef.current
      const shouldCarrySnapshot =
        previousPending?.previewSessionId === previewSessionId &&
        previousPending.options?.tabSnapshotDataUrl &&
        options &&
        !options.tabSnapshotDataUrl
      pendingPreviewUpdateRef.current = {
        previewSessionId,
        pointer,
        options: shouldCarrySnapshot
          ? {
              ...options,
              tabSnapshotDataUrl: previousPending.options?.tabSnapshotDataUrl,
            }
          : options,
      }
      if (previewUpdateRafRef.current !== null) return
      previewUpdateRafRef.current = window.requestAnimationFrame(flushPreviewUpdate)
    },
    [flushPreviewUpdate],
  )

  useEffect(() => {
    return () => {
      if (previewUpdateRafRef.current !== null) {
        window.cancelAnimationFrame(previewUpdateRafRef.current)
        previewUpdateRafRef.current = null
      }
      pendingPreviewUpdateRef.current = null
    }
  }, [])

  return scheduleUpdatePreview
}
