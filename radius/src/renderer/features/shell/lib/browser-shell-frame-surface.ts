import type { TabSlotView } from '@renderer/features/tabs/lib/tab-slots'

/**
 * The thin surface model handed from the session hook to the visual
 * shell. Mirrors the inspector/app `BrowserSurfaceProps` pattern: a
 * grouped, memoized payload that the shell renders without having to
 * know how it was assembled.
 */
export interface BrowserShellFrameSurface {
  layout: BrowserShellFrameLayout
  splitTree: BrowserShellFrameSplitTree
}

export interface BrowserShellFrameLayout {
  /** True when the active slot has more than one visible leaf. */
  isSplit: boolean
  /** Active contentview HTML fullscreen owner, if a page called requestFullscreen(). */
  htmlFullscreenWebContentsId: number | null
  /** Render-blocked when the profile context isn't ready yet. */
  profileReady: boolean
  /** Render-blocked when there's no active slot to project. */
  hasActiveSlot: boolean
}

export interface BrowserShellFrameSplitTree {
  /** The active slot's tree, or null when no slot is active. */
  activeSlot: TabSlotView | null
}
