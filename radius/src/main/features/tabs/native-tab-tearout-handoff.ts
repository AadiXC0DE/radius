import type { NativeTabTearOutSource } from '../native-shell/native-browser-shell-bridge'
import type { NativeTabTearOutPreviewBridge } from './native-tab-tearout-preview-bridge'

/** Start with only the split targets visible. AppKit retains the sidebar row
 * until a live detach decision permits the floating preview to claim it. */
export function updateNativeTabDragPreview(
  previewSessionId: string,
  state: { nativePreviewClaimed?: boolean; nativeDocked?: boolean },
  preview: Pick<NativeTabTearOutPreviewBridge,
    'isPreviewReady' | 'updatePreview' | 'beginLift' | 'returnToDockedReplica'>,
  current: NativeTabTearOutSource,
  source: (action: 'capture' | 'claim' | 'release') => NativeTabTearOutSource | null,
): boolean {
  if (state.nativePreviewClaimed) {
    return updateNativeTabTearOutMorph(previewSessionId, state, preview, current)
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

/** Returns true when the source sidebar owns the current drag geometry.
 * Reversals retarget once; ordinary pointer samples never restart the spring. */
export function updateNativeTabTearOutMorph(
  previewSessionId: string,
  state: { nativeDocked?: boolean },
  preview: Pick<NativeTabTearOutPreviewBridge, 'returnToDockedReplica' | 'updatePreview' | 'beginLift'>,
  source: NativeTabTearOutSource,
): boolean {
  if (source.docked) {
    if (!state.nativeDocked) {
      preview.returnToDockedReplica(previewSessionId, { bounds: source.tabRect, alphaOverride: 1 })
      state.nativeDocked = true
    } else {
      preview.updatePreview(previewSessionId, {
        bounds: source.tabRect, pointer: source.pointer, tabRect: source.tabRect, alphaOverride: 1,
      })
    }
    return true
  }
  if (state.nativeDocked) {
    // Do not jump to pointer-centered bounds before sampling the visible morph.
    preview.updatePreview(previewSessionId, { pointer: source.pointer })
    preview.beginLift(previewSessionId)
    state.nativeDocked = false
    return true
  }
  return false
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
    if (current && preview.returnToDockedReplica(previewSessionId, { bounds: current.tabRect, alphaOverride: 1 })) {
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
