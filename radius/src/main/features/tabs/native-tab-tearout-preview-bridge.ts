import { existsSync } from 'fs'
import { join } from 'path'

import { app } from 'electron'
import type { TabsOrientation } from '@shared/tabs/tab-tearout'
import type { TabTearOutDebugConfig } from '@shared/tabs/tab-tearout-debug'

type ScreenRect = {
  x: number
  y: number
  width: number
  height: number
}

type NativeTabPreviewModule = {
  beginLift: (sessionId: string) => boolean
  cancelPreview: (sessionId: string) => boolean
  endPreview: (sessionId: string, immediate?: boolean) => boolean
  getSplitDropZoneIntent?: (sessionId: string) => 'left' | 'right' | null
  isPreviewReady?: (sessionId: string) => boolean
  getPreviewBounds?: (sessionId: string) => ScreenRect | null
  isPreviewSettled?: (sessionId: string) => boolean
  performHapticFeedback?: (pattern: HapticFeedbackPattern) => boolean
  returnToDockedReplica: (sessionId: string, payloadJson: string) => boolean
  startPreview: (sessionId: string, sourceWindowHandle: Buffer, payloadJson: string) => boolean
  updatePreview: (sessionId: string, payloadJson: string) => boolean
}

/**
 * Trackpad/Force Touch haptic patterns we expose to the tear-out flow.
 *  - `alignment`   — soft tick, ideal for snap-into / snap-out gestures
 *  - `levelChange` — sharper double-tick, used for major state changes
 *  - `generic`     — fallback default
 */
export type HapticFeedbackPattern = 'alignment' | 'levelChange' | 'generic'

export type NativeTabPreviewStartPayload = {
  /** A pane's avatar is already window-shaped before native panel handoff. */
  sourceAlreadyLifted?: boolean
  /**
   * Optional initial NSPanel alpha override in 0..1. Lets renderer-owned
   * drag visuals keep ownership while the native session begins side effects.
   */
  alphaOverride?: number
  /** Resolved app/profile accent color for native split-drop affordances. */
  accentColor?: string
  appearance?: 'light' | 'dark'
  bounds: ScreenRect
  debugTuning?: TabTearOutDebugConfig
  debugRunId?: string
  /** Optional first panel frame for docked reordering before any update IPC. */
  initialPanelBounds?: ScreenRect
  pointer: { x: number; y: number }
  /**
   * Source-strip orientation. Native uses this to choose the docked
   * replica visual: horizontal renders the existing tab-shaped panel
   * (with optional flare wings), vertical renders a tall pill matching
   * the sidebar's tab row (no flares, all four corners rounded).
   * Defaults to `'horizontal'` for backward compatibility.
   */
  orientation?: TabsOrientation
  tab: {
    /**
     * Whether the source tab is currently active in the strip. Active tabs
     * carry visible flare wings; inactive tabs do not. Native uses this to
     * skip flare expansion in the panel size, the tab snapshot crop, and
     * the docked-replica mask, so dragging an inactive tab does not flash
     * empty strip background around the tab body.
     */
    active?: boolean
    favicon?: string
    title: string
    url: string
  }
  /** Host-window snapshot, used only to crop a horizontal docked row. */
  windowSnapshotDataUrl?: string
  /** Snapshot of the dragged tab's own native WebContents, not the host UI. */
  contentSnapshotDataUrl?: string
  /** Rasterised SVG snapshot of the source tab DOM. Native crossfades from this into the window snapshot. */
  tabSnapshotDataUrl?: string
  /** Native row snapshot contains foreground only; the panel supplies live glass. */
  nativeTabGlass?: boolean
  nativeTabGlassCornerRadius?: number
  tabRect: ScreenRect
}

export type NativeTabPreviewUpdatePayload = {
  /** Retarget an in-flight morph without first moving its visible pixels. */
  pointer: { x: number; y: number }
  tabRect?: ScreenRect
} | {
  /** Capture-only updates cannot move the pointer-owned panel. */
  contentSnapshotDataUrl: string
  accentColor?: string
  appearance?: 'light' | 'dark'
} | {
  accentColor?: string
  appearance?: 'light' | 'dark'
  bounds: ScreenRect
  debugTuning?: TabTearOutDebugConfig
  debugRunId?: string
  pointer: { x: number; y: number }
  /**
   * Updated tab-strip slot rect for the dragged tab. Native merges this
   * into the session's last payload so the cancel snapback uses it as the
   * target frame instead of the drag-start slot.
   */
  tabRect?: ScreenRect
  nativeTabGlassCornerRadius?: number
  /** Updated raster of the source tab DOM for docked replica restyling. */
  tabSnapshotDataUrl?: string
  /**
   * Optional NSPanel alpha override in 0..1. Used by the cross-window
   * tear-out hover path to hide the source-styled native panel while
   * the cursor is over another window's tab strip — the target's own
   * inactive-styled phantom slot then becomes the only visible drop
   * preview, so the incoming tab reads as unselected (matching where it
   * will actually land) instead of inheriting the source tab's selected
   * styling. Set to 0 to hide, ~1.0 to restore.
   */
  alphaOverride?: number
}

export type NativeTabPreviewReturnToDockedPayload = {
  accentColor?: string
  /** Optional final NSPanel alpha while returned to docked replica. */
  alphaOverride?: number
  appearance?: 'light' | 'dark'
  bounds: ScreenRect
}

export type NativeTabTearOutPreviewBridge = {
  /**
   * Trigger the docked-replica → lifted-preview transition. Idempotent and
   * safe to call before the native panel's first stable layout — the bridge
   * buffers the request and fires the lift once layout has settled.
   */
  beginLift: (sessionId: string) => boolean
  cancelPreview: (sessionId: string) => boolean
  endPreview: (sessionId: string, immediate?: boolean) => boolean
  getSplitDropZoneIntent: (sessionId: string) => 'left' | 'right' | null
  isAvailable: () => boolean
  isPreviewReady: (sessionId: string) => boolean
  getPreviewBounds: (sessionId: string) => ScreenRect | null
  isPreviewSettled: (sessionId: string) => boolean
  /**
   * Fire a one-shot trackpad haptic pulse via NSHapticFeedbackManager.
   * Silently no-ops on non-darwin or hardware without a Force Touch
   * trackpad. Used by the tear-out flow to add a tactile cue for the
   * lift-out and re-dock transitions.
   */
  performHapticFeedback: (pattern: HapticFeedbackPattern) => boolean
  /**
   * Reverse the lift: morph from its visible shape to the supplied
   * bounds and crossfade the chrome layers so the gesture can resume
   * in-strip reordering. Resets lift bookkeeping so a subsequent `beginLift`
   * call can re-lift the same session.
   */
  returnToDockedReplica: (sessionId: string, payload: NativeTabPreviewReturnToDockedPayload) => boolean
  startPreview: (sessionId: string, sourceWindowHandle: Buffer, payload: NativeTabPreviewStartPayload) => boolean
  updatePreview: (sessionId: string, payload: NativeTabPreviewUpdatePayload) => boolean
}

let cachedBridgeModule: NativeTabPreviewModule | null | undefined

function getCandidatePaths(): string[] {
  const moduleRelativePath = join('native', 'macos-tab-tearout-preview', 'build', 'Release', 'tab_tearout_preview_bridge.node')

  const packagedCandidate = app?.isPackaged
    ? join(process.resourcesPath, moduleRelativePath)
    : null

  const appPath = typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const devCandidate = join(appPath, moduleRelativePath)

  return [packagedCandidate, devCandidate].filter((value): value is string => Boolean(value))
}

function loadBridgeModule(): NativeTabPreviewModule | null {
  if (process.platform !== 'darwin') {
    return null
  }

  if (cachedBridgeModule !== undefined) {
    return cachedBridgeModule
  }

  for (const candidatePath of getCandidatePaths()) {
    if (!existsSync(candidatePath)) {
      continue
    }

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      cachedBridgeModule = require(candidatePath) as NativeTabPreviewModule
      return cachedBridgeModule
    } catch (error) {
      console.error('[browser-shell] failed to load tab tear-out preview bridge', error)
    }
  }

  cachedBridgeModule = null
  return cachedBridgeModule
}

export function createNativeTabTearOutPreviewBridge(): NativeTabTearOutPreviewBridge {
  return {
    beginLift(sessionId) {
      return loadBridgeModule()?.beginLift(sessionId) ?? false
    },
    cancelPreview(sessionId) {
      return loadBridgeModule()?.cancelPreview(sessionId) ?? false
    },
    endPreview(sessionId, immediate) {
      return loadBridgeModule()?.endPreview(sessionId, immediate) ?? false
    },
    getSplitDropZoneIntent(sessionId) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule || typeof bridgeModule.getSplitDropZoneIntent !== 'function') {
        return null
      }
      const intent = bridgeModule.getSplitDropZoneIntent(sessionId)
      return intent === 'left' || intent === 'right' ? intent : null
    },
    isAvailable() {
      return loadBridgeModule() !== null
    },
    isPreviewReady(sessionId) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule || typeof bridgeModule.isPreviewReady !== 'function') {
        return false
      }
      return bridgeModule.isPreviewReady(sessionId)
    },
    getPreviewBounds(sessionId) {
      return loadBridgeModule()?.getPreviewBounds?.(sessionId) ?? null
    },
    isPreviewSettled(sessionId) {
      return loadBridgeModule()?.isPreviewSettled?.(sessionId) ?? false
    },
    performHapticFeedback(pattern) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule || typeof bridgeModule.performHapticFeedback !== 'function') {
        return false
      }
      return bridgeModule.performHapticFeedback(pattern)
    },
    returnToDockedReplica(sessionId, payload) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule) {
        return false
      }
      return bridgeModule.returnToDockedReplica(sessionId, JSON.stringify(payload))
    },
    startPreview(sessionId, sourceWindowHandle, payload) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule) {
        return false
      }
      return bridgeModule.startPreview(sessionId, sourceWindowHandle, JSON.stringify(payload))
    },
    updatePreview(sessionId, payload) {
      const bridgeModule = loadBridgeModule()
      if (!bridgeModule) {
        return false
      }
      return bridgeModule.updatePreview(sessionId, JSON.stringify(payload))
    },
  }
}
