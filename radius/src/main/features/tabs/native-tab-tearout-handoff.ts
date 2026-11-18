import type { NativeTabTearOutSource } from '../native-shell/native-browser-shell-bridge'
import type { NativeTabTearOutPreviewBridge } from './native-tab-tearout-preview-bridge'

type NativeTabDragState = { nativePreviewClaimed?: boolean; nativeDocked?: boolean }
type NativeTabDragPreview = Pick<NativeTabTearOutPreviewBridge,
  'isPreviewReady' | 'updatePreview' | 'beginLift' | 'returnToDockedReplica'>
  & Partial<Pick<NativeTabTearOutPreviewBridge, 'getPreviewBounds'>>
/** Re-entry hands the row back on this pointer sample. Glass must not wait
 * for the detached preview's spring or a follow-up opacity transition. */
function returnToNativeSidebar(
  id: string, state: NativeTabDragState, preview: NativeTabDragPreview,
  source: (action: 'position' | 'release', returnFromRect?: NativeTabTearOutSource['tabRect']) => NativeTabTearOutSource | null,
): void {
  const current = source('position')
  if (!current?.docked) return
  const returnFromRect = preview.getPreviewBounds?.(id) ?? undefined
  if (!preview.returnToDockedReplica(id, { bounds: current.tabRect, alphaOverride: 0 })) return
  state.nativeDocked = true
  try {
    if (!source('release', returnFromRect)) {
      preview.updatePreview(id, { bounds: current.tabRect, pointer: current.pointer, alphaOverride: 1 })
      return
    }
  } catch (error) {
    preview.updatePreview(id, { bounds: current.tabRect, pointer: current.pointer, alphaOverride: 1 })
    console.warn('[tab-tearout] returning the native sidebar row failed', error)
    return
  }
  state.nativePreviewClaimed = false
  state.nativeDocked = true
}

/** Start with only the split targets visible. AppKit retains the sidebar row
 * until a live detach decision permits the floating preview to claim it. */
export function updateNativeTabDragPreview(
  previewSessionId: string,
  state: NativeTabDragState,
  preview: NativeTabDragPreview,
  current: NativeTabTearOutSource,
  source: (action: 'capture' | 'claim' | 'release' | 'position', returnFromRect?: NativeTabTearOutSource['tabRect']) => NativeTabTearOutSource | null,
): boolean {
  if (state.nativePreviewClaimed) {
    if (!current.docked) {
      if (!state.nativeDocked) return false
      preview.updatePreview(previewSessionId, { pointer: current.pointer })
      preview.beginLift(previewSessionId)
      state.nativeDocked = false
      return true
    }
    returnToNativeSidebar(previewSessionId, state, preview, source)
    return true
  }
  if (current.docked) {
    preview.updatePreview(previewSessionId, {
      bounds: current.tabRect, pointer: current.pointer, tabRect: current.tabRect, alphaOverride: 0,
    })
    return true
  }
  // Pin/group transitions can change the row after the preview was prepared.
  // Refresh those pixels while hidden, then transfer ownership synchronously.
  const captured = source('capture')
  if (!captured?.tabSnapshotDataUrl || !preview.updatePreview(previewSessionId, {
    bounds: captured.tabRect, pointer: captured.pointer, tabRect: captured.tabRect,
    tabSnapshotDataUrl: captured.tabSnapshotDataUrl, alphaOverride: 0,
    nativeTabGlassCornerRadius: captured.tabCornerRadius,
  })) {
    throw new Error('The native tab drag could not refresh its preview before handoff')
  }
  handoffNativeTabTearOutPreview(previewSessionId, preview, source)
  state.nativePreviewClaimed = true
  state.nativeDocked = false
  return true
}

/** Synchronous, native-thread ownership handoff: never await between hiding
 * the source row and displaying its replica in the floating panel. */
export function handoffNativeTabTearOutPreview(
  previewSessionId: string,
  preview: Pick<NativeTabTearOutPreviewBridge, 'isPreviewReady' | 'updatePreview' | 'beginLift'>,
  source: (action: 'claim' | 'release') => NativeTabTearOutSource | null,
): NativeTabTearOutSource {
  if (!preview.isPreviewReady(previewSessionId)) {
    throw new Error('The native tear-out preview did not become ready')
  }
  const claimed = source('claim')
  if (!claimed) throw new Error('The native tab drag ended before preview handoff')
  try {
    if (!preview.updatePreview(previewSessionId, {
      bounds: claimed.tabRect, pointer: claimed.pointer, alphaOverride: 0,
    }) || !preview.beginLift(previewSessionId)) {
      throw new Error('The native tear-out preview could not take ownership')
    }
  } catch (error) {
    source('release')
    throw error
  }
  return claimed
}

/** Keep a single visible owner through mouse-up, not just through re-entry.
 * A bounded wait also releases the row if a panel/window disappears. */
export async function returnNativeTabTearOutPreview(
  previewSessionId: string,
  preview: Pick<NativeTabTearOutPreviewBridge,
    'returnToDockedReplica' | 'isPreviewReady' | 'isPreviewSettled' | 'endPreview'>,
  source: (action: 'position' | 'release') => NativeTabTearOutSource | null,
  claimed = true,
): Promise<void> {
  try {
    // A reorder-only session never owned visible row pixels. Retire its split
    // targets without briefly revealing the hidden replica on mouse-up/Escape.
    const current = claimed ? source('position') : null
    if (current?.docked) {
      preview.returnToDockedReplica(previewSessionId, { bounds: current.tabRect, alphaOverride: 0 })
    } else if (current && preview.returnToDockedReplica(previewSessionId, { bounds: current.tabRect, alphaOverride: 1 })) {
      const deadline = performance.now() + 2_000
      while (preview.isPreviewReady(previewSessionId) && !preview.isPreviewSettled(previewSessionId)
        && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 8))
      }
    }
  } finally {
    // No await between returning the source pixels and retiring the replica.
    try {
      source('release')
    } finally {
      preview.endPreview(previewSessionId, true)
    }
  }
}
