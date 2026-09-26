import { randomUUID } from 'crypto'
import { BrowserWindow, ipcMain, screen } from 'electron'
import {
  getNativeBrowserShellTearOutTargetLayout,
  nativeBrowserShellTearOutSource,
  updateNativeBrowserShellTearOutTarget,
} from '@main/features/native-shell/native-browser-shell'
import { getNativeSidebarOverlayBridge } from '@main/features/sidebar/native-sidebar-overlay-bridge'
import { createNativeTabTearOutPreviewBridge } from '@main/features/tabs/native-tab-tearout-preview-bridge'
import { hitTestTearOutTargetLayout } from '@main/features/tabs/tab-tearout-target'
import { captureTearOutContentSnapshot } from '@main/features/tabs/tab-tearout-snapshot'
import { returnNativeTabTearOutPreview, updateNativeTabDragPreview } from '@main/features/tabs/native-tab-tearout-handoff'
import { getNativeAppearanceForWindow, type NativeAppearance } from '@main/lib/native-appearance'
import {
  getTabTearOutDebugConfig,
  getTabTearOutDebugExport,
  getTabTearOutDebugRuns,
  resetTabTearOutDebugConfig,
  updateTabTearOutDebugConfig,
} from '@main/features/tabs/tab-tearout-debug-store'
import {
  getDockedReplicaBoundsForReorder,
  getDockedReplicaPointerOffset,
  getPreviewBounds,
  getPreviewOffset,
  getPreviewSizeForSourceBounds,
  getTargetWindowBoundsForSourceBounds,
} from '@main/features/tabs/tab-tearout-geometry'
import type {
  BeginTearOutPreviewLiftRequest,
  BeginTearOutPreviewRequest,
  BeginTearOutPreviewResponse,
  CancelTearOutPreviewRequest,
  CommitTearOutPreviewRequest,
  GetTearOutSplitIntentRequest,
  NativeTearOutTargetPresentationEvent,
  PendingTearOutAdoption,
  ReturnTearOutToDockedReplicaRequest,
  ScreenPoint,
  ScreenRect,
  TabsOrientation,
  TargetTearOutAdoptedRequest,
  TearOutGroupSnapshot,
  TearOutSourceHoverStateEvent,
  TearOutTargetBarLayoutRequest,
  TearOutTargetCommitEvent,
  TearOutTargetHoverEnterEvent,
  TearOutTargetHoverLeaveEvent,
  TearOutTargetHoverUpdateEvent,
  TearOutHapticPattern,
  TearOutTargetTabSnapshot,
  UpdateTearOutPreviewRequest,
} from '@shared/tabs/tab-tearout'
import {
  TEAROUT_CONSUME_PENDING_CHANNEL,
  TEAROUT_HAS_PENDING_CHANNEL,
  TEAROUT_PENDING_AVAILABLE_EVENT,
  TEAROUT_PERFORM_HAPTIC_CHANNEL,
  TEAROUT_PREVIEW_BEGIN_CHANNEL,
  TEAROUT_PREVIEW_BEGIN_LIFT_CHANNEL,
  TEAROUT_PREVIEW_CANCEL_CHANNEL,
  TEAROUT_PREVIEW_COMMIT_CHANNEL,
  TEAROUT_PREVIEW_GET_SPLIT_INTENT_CHANNEL,
  TEAROUT_PREVIEW_DISCARD_PRIME_CHANNEL,
  TEAROUT_PREVIEW_PRIME_CHANNEL,
  TEAROUT_PREVIEW_RETURN_TO_DOCKED_CHANNEL,
  TEAROUT_PREVIEW_UPDATE_CHANNEL,
  TEAROUT_SOURCE_HOVER_STATE_EVENT,
  TEAROUT_TARGET_ADOPTED_CHANNEL,
  TEAROUT_TARGET_BAR_LAYOUT_CHANNEL,
  TEAROUT_TARGET_COMMIT_EVENT,
  TEAROUT_TARGET_HOVER_ENTER_EVENT,
  TEAROUT_TARGET_HOVER_LEAVE_EVENT,
  TEAROUT_TARGET_HOVER_UPDATE_EVENT,
} from '@shared/tabs/tab-tearout'
import type {
  DeepPartial,
  TabTearOutDebugConfig,
  TabTearOutDebugExportFormat,
} from '@shared/tabs/tab-tearout-debug'
import type { BrowserShellTabSessionSnapshot } from '@shared/tabs/tab-session'
import {
  TEAROUT_DEBUG_GET_CONFIG_CHANNEL,
  TEAROUT_DEBUG_GET_EXPORT_CHANNEL,
  TEAROUT_DEBUG_GET_RUNS_CHANNEL,
  TEAROUT_DEBUG_RESET_CONFIG_CHANNEL,
  TEAROUT_DEBUG_UPDATE_CONFIG_CHANNEL,
} from '@shared/tabs/tab-tearout-debug'

const tearOutPreviewBridge = createNativeTabTearOutPreviewBridge()
const PREVIEW_READY_WAIT_TIMEOUT_MS = 250
const PRIME_TTL_MS = 8000

type CreateTearOutWindow = (options?: {
  bounds?: Electron.Rectangle
  browserTabSessionWindow?: BrowserShellTabSessionSnapshot
  profileId?: string
  show?: boolean
}) => BrowserWindow

function createTearOutTargetWindow(
  createWindow: CreateTearOutWindow,
  bounds: Electron.Rectangle,
  profileId: string | null,
): BrowserWindow {
  const placeholderId = `tearout-prewarm:${randomUUID()}`
  return createWindow({
    bounds,
    browserTabSessionWindow: {
      version: 3,
      tabs: [{
        id: placeholderId,
        url: 'about:blank',
        title: '',
        restoreDisposition: 'immediate',
      }],
      groups: [],
      activeTabId: placeholderId,
    },
    profileId: profileId ?? undefined,
    show: false,
  })
}

async function waitForNativePreviewReady(previewSessionId: string): Promise<void> {
  const startedAt = Date.now()
  while (!tearOutPreviewBridge.isPreviewReady(previewSessionId)) {
    if (Date.now() - startedAt >= PREVIEW_READY_WAIT_TIMEOUT_MS) {
      break
    }
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
}

type TearOutPrimeState = {
  sourceBounds: Electron.Rectangle
  sourceWindowId: number
  targetWindow: BrowserWindow
  windowSnapshotDataUrl?: string
  staleTimeoutId: ReturnType<typeof setTimeout>
}

type CrossWindowHoverState = {
  /** Window currently being hovered as a cross-window drop target. */
  targetWindowId: number
  /** Insertion index inside the target's renderer-side tab order. */
  insertionIndex: number
  /** Native tab-strip insertion index resolved from the visual entry slots. */
  tabInsertionIndex: number
  /**
   * Slot size in CSS px that the target should reserve for the phantom.
   * Width when the target's strip is horizontal, height when vertical.
   */
  slotSizePx: number
  /** Target's strip orientation — passed back to the target so it can
   *  render the phantom in the right axis. */
  orientation: TabsOrientation
}

type TearOutPreviewSession = {
  nativeDragOperationId?: string
  nativePreviewClaimed?: boolean
  nativeDocked?: boolean
  closeSourceWindow: boolean
  debugRunId: string
  /**
   * Pointer-along-main-axis offset from the docked replica panel's
   * leading edge, captured at session begin. Used by the in-strip
   * `reordering` update phase to slide the panel along the strip's
   * main axis while keeping the cursor "grabbing" the same point on
   * the tab. Main-axis is X for horizontal strips, Y for vertical.
   */
  dockedReplicaPointerOffset: number
  /**
   * Source-strip orientation. Determines which axis the docked replica
   * locks during reordering and how the lifted preview / cancel snap
   * back are sized.
   */
  orientation: TabsOrientation
  /**
   * Whether the source tab was the active tab at session begin. Active tabs
   * have visible flare wings (CSS `.tab[data-active='true'] .tab-flare`);
   * inactive tabs do not. This flag controls flare expansion in the docked
   * replica panel sizing, the snapshot crop, and the cancel snapback target.
   */
  isActive: boolean
  lastPointer: ScreenPoint
  lastPreviewBounds: ScreenRect
  previewOffset: ScreenPoint
  previewSize: { width: number; height: number }
  /**
   * Profile id of the source window. Cached at session begin because the
   * source window may close while the gesture is in flight (its `tabs` go
   * to zero on commit) and we need it for the cross-window same-profile
   * eligibility filter on every update.
   */
  sourceProfileId: string | null
  group?: TearOutGroupSnapshot
  sourceWindowId: number
  tab: BeginTearOutPreviewRequest['tab']
  tabRect: ScreenRect
  targetWindow: BrowserWindow
  targetWindowOffset: ScreenPoint
  /** Currently-hovered cross-window drop target, or null when no other
   *  window's strip is under the cursor. */
  crossWindowHover: CrossWindowHoverState | null
  /**
   * Set when the commit routed adoption to a hovered same-profile window
   * instead of the prewarmed `targetWindow`. Causes
   * `TEAROUT_TARGET_ADOPTED_CHANNEL` to skip `showInactive()` on the
   * prewarmed window (already destroyed) and just clear session state.
   * The `adoptingWindowId` records which existing window will fire the
   * adopted-channel ack so we can route teardown correctly.
   */
  committedCrossWindow: { adoptingWindowId: number } | null
  /**
   * Armed at commit: if the adopting window never acks via
   * `markTabTearOutTargetAdopted` (renderer adopt failure, dead window),
   * the pending adoption is re-routed to the source window so the dragged
   * tab is never stranded. Cleared on ack and on session cleanup.
   */
  adoptAckTimeoutId?: ReturnType<typeof setTimeout>
}

type TabBarLayoutCacheEntry = {
  layout: TearOutTargetBarLayoutRequest
  updatedAtMs: number
}

const tearOutPreviewSessions = new Map<string, TearOutPreviewSession>()
const pendingAdoptions = new Map<number, PendingTearOutAdoption>()
const prewarmedTargetWindowIds = new Set<number>()
/**
 * Keyed by source window id. Source windows can only have one prime in flight
 * at a time; a fresh prime supersedes the previous one to keep the prewarmed
 * window aligned with the source's current bounds.
 */
const tearOutPreviewPrimes = new Map<number, TearOutPrimeState>()

/**
 * Per-window cached tab-bar layout (strip rect + per-slot rects in screen
 * coords) published by every TabsBar on mount/resize/tab-mutation/window-
 * move. Drives cross-window tear-out hit-testing without polling renderers
 * during the drag's hot path.
 */
const tabBarLayoutCache = new Map<number, TabBarLayoutCacheEntry>()
/** A cached layout older than this is considered stale and ignored by the
 *  hit-test, defending against missed window-move polls. */
const TAB_BAR_LAYOUT_STALE_MS = 5_000

/** How long a committed tear-out may wait for the adopting window's
 *  `markTabTearOutTargetAdopted` ack before the pending adoption falls back
 *  to the source window (renderer adopt failure, dead target window). */
const TEAROUT_ADOPT_ACK_TIMEOUT_MS = 5_000

/** Tracks which window currently holds an active cross-window hover for a
 *  given session. Defensive: at most one target per session at a time. */
const sessionToHoveredTargetWindowId = new Map<string, number>()
const nativeTargetOverlaySessions = new Set<string>()

function setNativeTargetOverlaySession(previewSessionId: string, active: boolean): void {
  if (active) {
    nativeTargetOverlaySessions.add(previewSessionId)
  } else {
    nativeTargetOverlaySessions.delete(previewSessionId)
  }
  getNativeSidebarOverlayBridge().setSuppressedForNativeTarget(
    nativeTargetOverlaySessions.size > 0,
  )
}

/**
 * AppKit exclusively owns target presentation when a native shell is attached.
 * Renderer events remain only for horizontal/non-native windows; a failed
 * native update must not wake the hidden vertical React phantom as a fallback.
 */
function publishTearOutTargetPresentation(
  targetWindow: BrowserWindow,
  event: NativeTearOutTargetPresentationEvent,
): boolean {
  const nativeLayout = getNativeBrowserShellTearOutTargetLayout(targetWindow.id)
  if (nativeLayout !== undefined) {
    const handled = updateNativeBrowserShellTearOutTarget(targetWindow.id, event)
    if (event.action === 'enter' && handled) {
      // The legacy focus-mode panel is a separate child NSPanel and can sit
      // above the integrated Swift shell. Suspend it without destroying its
      // session while AppKit owns the tear-out target presentation.
      setNativeTargetOverlaySession(event.previewSessionId, true)
    } else if (event.action === 'leave' || event.action === 'commit') {
      setNativeTargetOverlaySession(event.previewSessionId, false)
    }
    return handled
  }
  const channel = event.action === 'enter'
    ? TEAROUT_TARGET_HOVER_ENTER_EVENT
    : event.action === 'update'
      ? TEAROUT_TARGET_HOVER_UPDATE_EVENT
      : event.action === 'leave'
        ? TEAROUT_TARGET_HOVER_LEAVE_EVENT
        : TEAROUT_TARGET_COMMIT_EVENT
  targetWindow.webContents.send(channel, event)
  return true
}

export function queuePendingTabAdoption(
  targetWindow: BrowserWindow,
  pending: Omit<PendingTearOutAdoption, 'previewSessionId'> & { previewSessionId?: string },
): string {
  const previewSessionId = pending.previewSessionId ?? `external:${randomUUID()}`
  pendingAdoptions.set(targetWindow.id, {
    ...pending,
    previewSessionId,
  })
  if (!targetWindow.isDestroyed()) {
    targetWindow.webContents.send(TEAROUT_PENDING_AVAILABLE_EVENT, {
      previewSessionId,
    })
  }
  return previewSessionId
}

async function captureWindowSnapshotDataUrl(window: BrowserWindow): Promise<string | undefined> {
  if (window.isDestroyed()) {
    return undefined
  }

  const image = await window.webContents.capturePage()
  if (image.isEmpty()) {
    return undefined
  }

  const windowSnapshotDataUrl = `data:image/png;base64,${image.toPNG().toString('base64')}`
  return windowSnapshotDataUrl
}

function discardPrimeForSourceWindow(sourceWindowId: number): void {
  const prime = tearOutPreviewPrimes.get(sourceWindowId)
  if (!prime) {
    return
  }
  tearOutPreviewPrimes.delete(sourceWindowId)
  prewarmedTargetWindowIds.delete(prime.targetWindow.id)
  clearTimeout(prime.staleTimeoutId)
  if (!prime.targetWindow.isDestroyed()) {
    prime.targetWindow.close()
  }
}

function cleanupPreviewSession(previewSessionId: string, reasonWindowId?: number, mode: 'cancel' | 'commit' | 'discard' = 'discard'): Promise<void> | void {
  const session = tearOutPreviewSessions.get(previewSessionId)
  if (!session) {
    return
  }

  tearOutPreviewSessions.delete(previewSessionId)
  const nativeOperationId = session.nativeDragOperationId
  const nativeReturn = mode === 'cancel' && nativeOperationId
    ? returnNativeTabTearOutPreview(previewSessionId, tearOutPreviewBridge,
      action => nativeBrowserShellTearOutSource(session.sourceWindowId, nativeOperationId, session.tab.tabId, action),
      session.nativePreviewClaimed === true)
      .catch(error => console.warn('[tab-tearout] native return failed', error))
    : undefined
  if (session.nativeDragOperationId && !nativeReturn) {
    nativeBrowserShellTearOutSource(session.sourceWindowId, session.nativeDragOperationId,
      session.tab.tabId, 'release')
  }
  setNativeTargetOverlaySession(previewSessionId, false)
  if (session.adoptAckTimeoutId !== undefined) {
    clearTimeout(session.adoptAckTimeoutId)
    session.adoptAckTimeoutId = undefined
  }
  pendingAdoptions.delete(session.targetWindow.id)
  prewarmedTargetWindowIds.delete(session.targetWindow.id)
  // Always tear down any cross-window hover state for this session so a
  // stale phantom slot cannot persist in a target's tab bar after the
  // session dies for any reason (cancel, commit, source-window close).
  const hoveredTargetId = sessionToHoveredTargetWindowId.get(previewSessionId)
  if (hoveredTargetId !== undefined) {
    sessionToHoveredTargetWindowId.delete(previewSessionId)
    const previousTargetWindow = BrowserWindow.fromId(hoveredTargetId)
    if (previousTargetWindow && !previousTargetWindow.isDestroyed()) {
      const payload: TearOutTargetHoverLeaveEvent = { previewSessionId }
      publishTearOutTargetPresentation(previousTargetWindow, {
        action: 'leave',
        ...payload,
      })
    }
  }
  if (!nativeReturn) {
    if (mode === 'cancel') {
      tearOutPreviewBridge.cancelPreview(previewSessionId)
    } else {
      tearOutPreviewBridge.endPreview(previewSessionId)
    }
  }

  // In `commit` mode the target window is the brand-new home for the torn
  // tab — closing it here would immediately destroy the window the user
  // just dragged out. Only the `cancel` / `discard` paths should free the
  // speculatively-created target window. (Confirmed via runtime logs:
  // `targetIsDestroyed: true` 250 ms after `showInactive` previously.)
  if (mode !== 'commit' && reasonWindowId !== session.targetWindow.id && !session.targetWindow.isDestroyed()) {
    session.targetWindow.close()
  }
  return nativeReturn
}

export function cleanupTabTearOutState(windowId: number): void {
  pendingAdoptions.delete(windowId)
  prewarmedTargetWindowIds.delete(windowId)
  tabBarLayoutCache.delete(windowId)

  // Clear primes that referenced this window, either as source or as the
  // already-allocated hidden target.
  discardPrimeForSourceWindow(windowId)
  for (const [sourceWindowId, prime] of tearOutPreviewPrimes) {
    if (prime.targetWindow.id === windowId) {
      discardPrimeForSourceWindow(sourceWindowId)
    }
  }

  // Drop any session whose source or pre-warmed target window just closed,
  // and clear cross-window hover state if this window was the hover target.
  for (const [previewSessionId, session] of tearOutPreviewSessions) {
    // Cross-window commit decommissions the unused prewarmed window via
    // `prewarmed.close()`, which fires this cleanup. We MUST keep the
    // session alive until the actual adopting window's `markTabTearOut
    // TargetAdopted` ack arrives — otherwise the adopted-channel
    // handler's `if (!session) return` short-circuits and the
    // closeSourceWindow side-effect (closing the source window when its
    // last tab moved cross-window) never runs. Confirmed by debug logs:
    // session.targetWindow.id === closing windowId triggered
    // cleanupPreviewSession → session deletion → adopted handler saw
    // sessionExists:false → no source close.
    const isCrossWindowAdoptionPending =
      session.committedCrossWindow !== null &&
      session.targetWindow.id === windowId
    if (isCrossWindowAdoptionPending) {
      continue
    }
    if (session.sourceWindowId === windowId || session.targetWindow.id === windowId) {
      cleanupPreviewSession(previewSessionId, windowId)
    } else if (session.crossWindowHover?.targetWindowId === windowId) {
      session.crossWindowHover = null
      sessionToHoveredTargetWindowId.delete(previewSessionId)
    }
  }
}

export function registerTabTearOutHandlers(
  createWindow: CreateTearOutWindow,
  getWindowProfileId: (windowId: number) => string | null,
  /**
   * Enumerator for all live windows belonging to a given profile. Drives
   * cross-window tear-out hit-testing — main hit-tests the cursor against
   * every other same-profile window's cached tab-bar layout to decide
   * whether the user is hovering an existing window's strip.
   */
  getWindowsForProfile: (profileId: string) => BrowserWindow[],
): void {
  /**
   * Hit-test `pointer` (in screen coords) against every same-profile,
   * non-source candidate window's cached tab-bar layout. Returns the first
   * window whose strip contains the pointer along with the insertion index
   * computed from the slot midpoints. Returns null when no candidate
   * matches (typical case: cursor is over empty space or a different app).
   */
  function hitTestTargetWindow(
    sourceWindowId: number,
    sourceProfileId: string | null,
    pointer: ScreenPoint,
  ): {
    windowId: number
    insertionIndex: number
    tabInsertionIndex: number
    slotSizePx: number
    orientation: TabsOrientation
  } | null {
    if (!sourceProfileId) return null
    const candidates = getWindowsForProfile(sourceProfileId)
    const nowMs = Date.now()
    for (const candidate of candidates) {
      if (candidate.id === sourceWindowId) continue
      if (candidate.isDestroyed()) continue
      if (candidate.isMinimized() || !candidate.isVisible()) continue
      // Skip windows we treat as ephemeral targets for the *current*
      // gesture: the prewarmed hidden new-window has not been shown yet
      // and is not a valid drop destination.
      if (prewarmedTargetWindowIds.has(candidate.id)) continue
      const nativeLayout = getNativeBrowserShellTearOutTargetLayout(candidate.id)
      const layout = nativeLayout === undefined
        ? (() => {
            const cached = tabBarLayoutCache.get(candidate.id)
            if (!cached || nowMs - cached.updatedAtMs > TAB_BAR_LAYOUT_STALE_MS) return null
            return cached.layout
          })()
        : nativeLayout
      // `null` means AppKit owns this window but has no eligible target bar.
      // Never fall back to renderer geometry for a native-shell window.
      if (!layout) continue
      const hit = hitTestTearOutTargetLayout(layout, pointer)
      if (!hit) continue
      return {
        windowId: candidate.id,
        ...hit,
      }
    }
    return null
  }

  /**
   * If the adopting window never acks the handoff, re-route the pending
   * adoption to the source window (append at end) so the dragged tab is
   * never stranded in limbo, then tear the preview session down.
   */
  function armAdoptAckFallback(
    previewSessionId: string,
    session: TearOutPreviewSession,
    adoptingWindowId: number,
  ): void {
    if (session.adoptAckTimeoutId !== undefined) {
      clearTimeout(session.adoptAckTimeoutId)
    }
    session.adoptAckTimeoutId = setTimeout(() => {
      session.adoptAckTimeoutId = undefined
      if (tearOutPreviewSessions.get(previewSessionId) !== session) return
      const pending = pendingAdoptions.get(adoptingWindowId) ?? null
      if (pending) pendingAdoptions.delete(adoptingWindowId)
      const sourceWindow = BrowserWindow.fromId(session.sourceWindowId)
      // Never close the source after a failed handoff, even if the dragged
      // tab was its last one — the tab is about to come back.
      session.closeSourceWindow = false
      cleanupPreviewSession(previewSessionId, undefined, 'cancel')
      if (
        pending &&
        pending.previewSessionId === previewSessionId &&
        sourceWindow &&
        !sourceWindow.isDestroyed()
      ) {
        // A defined insertionIndex keeps the source renderer's adopt path
        // out of its "replace prewarmed placeholder tabs" branch; the
        // renderer clamps it to the end of the strip.
        queuePendingTabAdoption(sourceWindow, {
          ...pending,
          insertionIndex: Number.MAX_SAFE_INTEGER,
        })
      }
    }, TEAROUT_ADOPT_ACK_TIMEOUT_MS)
  }

  function buildHoverTabSnapshot(
    session: TearOutPreviewSession,
  ): TearOutTargetTabSnapshot {
    return {
      active: Boolean(session.tab.active),
      favicon: session.tab.favicons[0] || undefined,
      tabId: session.tab.tabId,
      title: session.tab.title,
      url: session.tab.url,
    }
  }

  function getSessionAppearance(session: TearOutPreviewSession): NativeAppearance {
    return getNativeAppearanceForWindow(
      BrowserWindow.fromId(session.sourceWindowId) ?? session.targetWindow,
    )
  }

  /**
   * Mirror the cross-window hover state to the *source* renderer so its
   * pointerEnd handler can override its in-source-Y-band check and
   * commit when releasing over a target window's bar that happens to
   * sit at the same screen Y as the source's strip. Idempotent.
   */
  function publishSourceHoverState(
    previewSessionId: string,
    session: TearOutPreviewSession,
    active: boolean,
  ): void {
    const sourceWindow = BrowserWindow.fromId(session.sourceWindowId)
    if (!sourceWindow || sourceWindow.isDestroyed()) return
    const payload: TearOutSourceHoverStateEvent = { previewSessionId, active }
    sourceWindow.webContents.send(TEAROUT_SOURCE_HOVER_STATE_EVENT, payload)
  }

  /**
   * Send a `target-hover-leave` IPC to the previously-hovered target (if
   * any) so it can clear its phantom slot. Idempotent.
   */
  function clearCrossWindowHover(
    previewSessionId: string,
    session: TearOutPreviewSession,
  ): void {
    const previousTargetId = sessionToHoveredTargetWindowId.get(previewSessionId)
    if (previousTargetId === undefined) return
    sessionToHoveredTargetWindowId.delete(previewSessionId)
    session.crossWindowHover = null
    const previousWindow = BrowserWindow.fromId(previousTargetId)
    if (previousWindow && !previousWindow.isDestroyed()) {
      const payload: TearOutTargetHoverLeaveEvent = { previewSessionId }
      publishTearOutTargetPresentation(previousWindow, {
        action: 'leave',
        ...payload,
      })
    }
    // Source loses its "hovering target" state too — pointerEnd should
    // fall back to the standard band-check after this.
    publishSourceHoverState(previewSessionId, session, false)
  }

  /**
   * Reconcile the renderer-reported hover state with what we just hit-
   * tested. Fires enter / update / leave IPCs as needed. Returns a
   * directive describing what the native panel should do — `enter`
   * (animated dock-in via returnToDockedReplica), `leave` (animated
   * re-lift via beginLift), or `sliding` (continuous updatePreview with
   * the current sliding bounds). Returning a directive instead of
   * touching the native panel here keeps the panel call adjacent to the
   * "lifted bounds" call in the parent so we never fire conflicting
   * animations on the same frame.
   */
  function applyCrossWindowHover(
    previewSessionId: string,
    session: TearOutPreviewSession,
    pointer: ScreenPoint,
    hit: {
      windowId: number
      insertionIndex: number
      tabInsertionIndex: number
      slotSizePx: number
      orientation: TabsOrientation
    } | null,
  ): 'enter' | 'leave' | 'sliding' | 'idle' {
    const previousHover = session.crossWindowHover
    if (!hit) {
      if (previousHover) {
        clearCrossWindowHover(previewSessionId, session)
        return 'leave'
      }
      return 'idle'
    }

    const targetWindow = BrowserWindow.fromId(hit.windowId)
    if (!targetWindow || targetWindow.isDestroyed()) {
      if (previousHover) {
        clearCrossWindowHover(previewSessionId, session)
        return 'leave'
      }
      return 'idle'
    }

    const groupSlotMultiplier = Math.max(1, session.group?.tabs.length ?? 1)
    const slotSizePx = hit.slotSizePx * groupSlotMultiplier

    if (!previousHover || previousHover.targetWindowId !== hit.windowId) {
      // New hover target — clear the previous one (different window) then
      // fire `enter` on the new one.
      if (previousHover) clearCrossWindowHover(previewSessionId, session)
      session.crossWindowHover = {
        targetWindowId: hit.windowId,
        insertionIndex: hit.insertionIndex,
        tabInsertionIndex: hit.tabInsertionIndex,
        slotSizePx,
        orientation: hit.orientation,
      }
      sessionToHoveredTargetWindowId.set(previewSessionId, hit.windowId)
      const enterPayload: TearOutTargetHoverEnterEvent = {
        previewSessionId,
        group: session.group,
        insertionIndex: hit.insertionIndex,
        slotSizePx,
        cursorScreenX: pointer.x,
        cursorScreenY: pointer.y,
        orientation: hit.orientation,
        tab: buildHoverTabSnapshot(session),
      }
      publishTearOutTargetPresentation(targetWindow, {
        action: 'enter',
        ...enterPayload,
      })
      // Tell the SOURCE the cursor is now over a target's bar so its
      // pointerEnd handler treats releases as commit, regardless of
      // whether the cursor lands inside the source's own Y band (a
      // common false-positive when both windows share a screen Y).
      publishSourceHoverState(previewSessionId, session, true)
      return 'enter'
    }

    // Same target — fire `target-hover-update` on EVERY pointer move so
    // the target's phantom ghost can slide under the cursor smoothly
    // between insertion-index midpoint crossings. The renderer uses a
    // direct DOM transform (rAF-coalesced, no React re-render unless
    // insertionIndex/slotSize actually changed) so the per-pointer
    // cost is just one IPC + one style write.
    if (
      previousHover.insertionIndex !== hit.insertionIndex ||
      previousHover.tabInsertionIndex !== hit.tabInsertionIndex ||
      previousHover.slotSizePx !== slotSizePx
    ) {
      session.crossWindowHover = {
        ...previousHover,
        insertionIndex: hit.insertionIndex,
        tabInsertionIndex: hit.tabInsertionIndex,
        slotSizePx,
      }
    }
    const updatePayload: TearOutTargetHoverUpdateEvent = {
      previewSessionId,
      insertionIndex: hit.insertionIndex,
      slotSizePx,
      cursorScreenX: pointer.x,
      cursorScreenY: pointer.y,
      orientation: hit.orientation,
    }
    publishTearOutTargetPresentation(targetWindow, {
      action: 'update',
      ...updatePayload,
    })
    return 'sliding'
  }

  ipcMain.on(
    TEAROUT_TARGET_BAR_LAYOUT_CHANNEL,
    (event, request: TearOutTargetBarLayoutRequest) => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) return
      tabBarLayoutCache.set(window.id, {
        layout: request,
        updatedAtMs: Date.now(),
      })
    },
  )

  // Renderer-driven haptic taps (e.g. neighbour-swap during in-strip
  // reorder). Lift-out and re-dock haptics live in their own channels
  // since they're already main-side transitions; this one exists for
  // taps that have no main-side counterpart.
  ipcMain.on(TEAROUT_PERFORM_HAPTIC_CHANNEL, (_event, pattern: TearOutHapticPattern) => {
    tearOutPreviewBridge.performHapticFeedback(pattern)
  })

  ipcMain.handle(TEAROUT_DEBUG_GET_CONFIG_CHANNEL, () => {
    return getTabTearOutDebugConfig()
  })

  ipcMain.handle(
    TEAROUT_DEBUG_UPDATE_CONFIG_CHANNEL,
    (_event, patch: DeepPartial<TabTearOutDebugConfig>) => {
      return updateTabTearOutDebugConfig(patch)
    },
  )

  ipcMain.handle(TEAROUT_DEBUG_RESET_CONFIG_CHANNEL, () => {
    return resetTabTearOutDebugConfig()
  })

  ipcMain.handle(TEAROUT_DEBUG_GET_RUNS_CHANNEL, async () => {
    return getTabTearOutDebugRuns()
  })

  ipcMain.handle(
    TEAROUT_DEBUG_GET_EXPORT_CHANNEL,
    (_event, format: TabTearOutDebugExportFormat) => {
      return getTabTearOutDebugExport(format)
    },
  )

  ipcMain.handle(TEAROUT_PREVIEW_PRIME_CHANNEL, async (event) => {
    const sourceWindow = BrowserWindow.fromWebContents(event.sender)
    if (!sourceWindow) {
      return
    }

    // A new prime supersedes any stale one so the prewarmed window's bounds
    // stay in sync with the source if the user moved/resized between presses.
    discardPrimeForSourceWindow(sourceWindow.id)

    const sourceBounds = sourceWindow.getBounds()
    const targetWindow = createTearOutTargetWindow(
      createWindow,
      { ...sourceBounds },
      getWindowProfileId(sourceWindow.id),
    )
    const windowSnapshotDataUrl = await captureWindowSnapshotDataUrl(sourceWindow)
    prewarmedTargetWindowIds.add(targetWindow.id)
    const staleTimeoutId = setTimeout(() => {
      discardPrimeForSourceWindow(sourceWindow.id)
    }, PRIME_TTL_MS)
    tearOutPreviewPrimes.set(sourceWindow.id, {
      sourceBounds,
      sourceWindowId: sourceWindow.id,
      targetWindow,
      windowSnapshotDataUrl,
      staleTimeoutId,
    })
  })

  ipcMain.handle(TEAROUT_PREVIEW_DISCARD_PRIME_CHANNEL, (event) => {
    const sourceWindow = BrowserWindow.fromWebContents(event.sender)
    if (!sourceWindow) {
      return
    }
    discardPrimeForSourceWindow(sourceWindow.id)
  })

  ipcMain.handle(
    TEAROUT_PREVIEW_BEGIN_CHANNEL,
    async (event, request: BeginTearOutPreviewRequest): Promise<BeginTearOutPreviewResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow) {
        throw new Error('Could not resolve source BrowserWindow for tear-out preview')
      }

      const nativeSource = request.nativeDragOperationId
        ? nativeBrowserShellTearOutSource(sourceWindow.id, request.nativeDragOperationId, request.tab.tabId, 'capture')
        : null
      if (request.nativeDragOperationId && !nativeSource?.tabSnapshotDataUrl) {
        throw new Error('The native tab drag ended before its preview was prepared')
      }

      const previewSessionId = randomUUID()
      const debugRunId = request.debugRunId ?? previewSessionId
      const sourceBounds = sourceWindow.getBounds()

      // Consume a prewarmed hidden window if one exists for this source so the
      // begin path is ~free of heavy work and the visible motion can start in
      // the same frame as the renderer's tab collapse.
      const primedState = tearOutPreviewPrimes.get(sourceWindow.id) ?? null
      let targetWindow: BrowserWindow
      let windowSnapshotDataUrl = primedState?.windowSnapshotDataUrl
      if (primedState && !primedState.targetWindow.isDestroyed()) {
        clearTimeout(primedState.staleTimeoutId)
        tearOutPreviewPrimes.delete(sourceWindow.id)
        targetWindow = primedState.targetWindow
        targetWindow.setBounds(
          getTargetWindowBoundsForSourceBounds(sourceBounds, request.pointer, request.tabRect),
        )
      } else {
        targetWindow = createTearOutTargetWindow(
          createWindow,
          getTargetWindowBoundsForSourceBounds(sourceBounds, request.pointer, request.tabRect),
          getWindowProfileId(sourceWindow.id),
        )
      }
      prewarmedTargetWindowIds.add(targetWindow.id)

      if (!windowSnapshotDataUrl && request.orientation !== 'vertical' && !request.tabSnapshotDataUrl) {
        windowSnapshotDataUrl = await captureWindowSnapshotDataUrl(sourceWindow)
      }

      const targetBounds = targetWindow.getBounds()
      const previewSize = getPreviewSizeForSourceBounds(sourceBounds)
      const sourceOrientation: TabsOrientation = request.orientation ?? 'horizontal'
      const previewOffset = getPreviewOffset(request.pointer, request.tabRect, previewSize, sourceOrientation)
      const previewBounds = getPreviewBounds(request.pointer, previewOffset, previewSize)
      const isActive = Boolean(request.tab.active)
      const dockedReplicaPointerOffset = getDockedReplicaPointerOffset(
        request.pointer,
        request.tabRect,
        isActive,
        sourceOrientation,
      )
      const initialReorderPointer = nativeSource?.pointer ?? (request.initialPhase === 'reordering'
        ? screen.getCursorScreenPoint()
        : request.pointer)
      const initialPanelBounds = request.initialPhase === 'reordering'
        ? getDockedReplicaBoundsForReorder(
            initialReorderPointer,
            request.tabRect,
            dockedReplicaPointerOffset,
            isActive,
            sourceOrientation,
          )
        : undefined

      tearOutPreviewSessions.set(previewSessionId, {
        nativeDragOperationId: request.nativeDragOperationId,
        closeSourceWindow: false,
        debugRunId,
        dockedReplicaPointerOffset,
        orientation: sourceOrientation,
        isActive,
        lastPointer: request.pointer,
        lastPreviewBounds: previewBounds,
        previewOffset,
        previewSize,
        sourceProfileId: getWindowProfileId(sourceWindow.id),
        group: request.group,
        sourceWindowId: sourceWindow.id,
        tab: request.tab,
        tabRect: request.tabRect,
        targetWindow,
        targetWindowOffset: {
          x: Math.round(request.pointer.x - targetBounds.x),
          y: Math.round(request.pointer.y - targetBounds.y),
        },
        crossWindowHover: null,
        committedCrossWindow: null,
      })

      const started = tearOutPreviewBridge.startPreview(previewSessionId, sourceWindow.getNativeWindowHandle(), {
        accentColor: request.accentColor,
        appearance: getNativeAppearanceForWindow(sourceWindow),
        alphaOverride: nativeSource ? 0 : request.alphaOverride,
        bounds: previewBounds,
        debugTuning: getTabTearOutDebugConfig(),
        debugRunId,
        initialPanelBounds: nativeSource?.tabRect ?? initialPanelBounds,
        pointer: request.pointer,
        orientation: sourceOrientation,
        tab: {
          active: isActive,
          favicon: request.tab.favicons[0] || undefined,
          title: request.tab.title,
          url: request.tab.url,
        },
        windowSnapshotDataUrl,
        tabSnapshotDataUrl: nativeSource?.tabSnapshotDataUrl ?? request.tabSnapshotDataUrl,
        tabRect: request.tabRect,
      })
      if (!started) {
        cleanupPreviewSession(previewSessionId)
        throw new Error('The native tear-out preview could not be started')
      }

      // Start the native preview immediately. Capturing a page can wait for a
      // compositor frame; it must not stall the drag or change which tab owns it.
      void captureTearOutContentSnapshot(sourceWindow, request.tab).then((contentSnapshotDataUrl) => {
        const session = tearOutPreviewSessions.get(previewSessionId)
        if (!contentSnapshotDataUrl || !session || sourceWindow.isDestroyed() || session.sourceWindowId !== sourceWindow.id) return
        tearOutPreviewBridge.updatePreview(previewSessionId, {
          contentSnapshotDataUrl,
          appearance: getSessionAppearance(session),
        })
      }).catch((error: unknown) => {
        console.warn('[browser-shell] tear-out preview capture delivery failed', { previewSessionId, error })
      })

      await waitForNativePreviewReady(previewSessionId)

      if (request.nativeDragOperationId) {
        const nativeDragOperationId = request.nativeDragOperationId
        // Preparing split targets does not transfer the row. Re-read AppKit's
        // live placement: allocation can finish before or after detach.
        const session = tearOutPreviewSessions.get(previewSessionId)
        if (!session) {
          cleanupPreviewSession(previewSessionId)
          throw new Error('The native tear-out preview ended before handoff')
        }
        try {
          const current = nativeBrowserShellTearOutSource(sourceWindow.id,
            nativeDragOperationId, request.tab.tabId, 'position')
          if (!current) throw new Error('The native tab drag ended before preview handoff')
          updateNativeTabDragPreview(previewSessionId, session, tearOutPreviewBridge, current,
            (action) => nativeBrowserShellTearOutSource(sourceWindow.id,
              nativeDragOperationId, request.tab.tabId, action))
          session.lastPointer = current.pointer
          session.lastPreviewBounds = current.docked ? current.tabRect
            : getPreviewBounds(current.pointer, session.previewOffset, session.previewSize)
        } catch (error) {
          cleanupPreviewSession(previewSessionId)
          throw error
        }
      }

      // Native-sidebar drags use AppKit's live placement above. Other drag
      // callers can still request an immediate lift through their initial phase.
      if (!request.nativeDragOperationId && request.initialPhase === 'lifting' && tearOutPreviewSessions.has(previewSessionId)) {
        tearOutPreviewBridge.beginLift(previewSessionId)
      }

      return {
        previewSessionId,
        windowId: targetWindow.id,
      }
    },
  )

  ipcMain.handle(TEAROUT_PREVIEW_UPDATE_CHANNEL, (_event, request: UpdateTearOutPreviewRequest) => {
    const session = tearOutPreviewSessions.get(request.previewSessionId)
    if (!session) {
      return
    }

    const targetWindow = session.targetWindow
    if (targetWindow.isDestroyed()) {
      cleanupPreviewSession(request.previewSessionId, targetWindow.id)
      return
    }

    const phase = request.phase ?? 'lifting'
    // Transport may deliver an older pointer after native has already claimed
    // a newer row position. Keep AppKit's current drag authoritative, and stop
    // accepting old geometry after native re-entry/cancellation.
    const nativeOperationId = session.nativeDragOperationId
    const liveSource = nativeOperationId
      ? nativeBrowserShellTearOutSource(session.sourceWindowId, nativeOperationId,
        session.tab.tabId, 'position')
      : null
    if (nativeOperationId && !liveSource) return
    const pointer = liveSource?.pointer ?? request.pointer
    if (liveSource?.docked) {
      if (session.crossWindowHover) clearCrossWindowHover(request.previewSessionId, session)
      session.tabRect = liveSource.tabRect
      session.lastPointer = pointer
      session.lastPreviewBounds = liveSource.tabRect
    }
    if (liveSource && nativeOperationId && updateNativeTabDragPreview(request.previewSessionId, session, tearOutPreviewBridge, liveSource,
      action => nativeBrowserShellTearOutSource(session.sourceWindowId, nativeOperationId,
        session.tab.tabId, action))) {
      return
    }
    if (phase === 'reordering') {
      // In-strip drag: keep the panel at docked size + tab strip Y, slide
      // X with the pointer. Don't move the hidden target window — its
      // position only matters once we commit to a tear-out, and committing
      // requires transitioning to the lifting phase first.
      //
      // Cross-window hover does not apply during reordering (cursor is
      // still inside the source's tab band). Defensively clear any stale
      // hover state from a previous lifting → reordering transition.
      if (session.crossWindowHover) {
        clearCrossWindowHover(request.previewSessionId, session)
      }
      // If the renderer supplied an updated `tabRect` (the current slot
      // position after any reorders), store it on the session AND forward
      // it to native so the merged `lastPayload.tabRect` drives the cancel
      // snapback target. Without this the panel visibly snaps back to the
      // drag-start slot even if the tab has been moved elsewhere.
      if (request.tabRect) {
        session.tabRect = request.tabRect
      }
      const nextPanelBounds = getDockedReplicaBoundsForReorder(
        pointer,
        session.tabRect,
        session.dockedReplicaPointerOffset,
        session.isActive,
        session.orientation,
      )
      session.lastPointer = pointer
      session.lastPreviewBounds = nextPanelBounds
      tearOutPreviewBridge.updatePreview(request.previewSessionId, {
        alphaOverride: request.alphaOverride,
        appearance: getSessionAppearance(session),
        bounds: nextPanelBounds,
        debugTuning: getTabTearOutDebugConfig(),
        debugRunId: session.debugRunId,
        pointer: pointer,
        tabSnapshotDataUrl: request.tabSnapshotDataUrl,
        tabRect: request.tabRect ?? session.tabRect,
      })
      return
    }

    const bounds = targetWindow.getBounds()
    const liftedPanelBounds = getPreviewBounds(pointer, session.previewOffset, session.previewSize)

    // Cross-window hit-test: is the cursor over another same-profile
    // window's tab bar? Returns a directive that tells us whether to
    // animate-in (returnToDockedReplica), animate-out (beginLift), or
    // continuously slide (updatePreview) — mirrors the same-window
    // in-strip-drag transitions exactly so the visual is identical.
    const hit = hitTestTargetWindow(
      session.sourceWindowId,
      session.sourceProfileId,
      pointer,
    )
    const directive = applyCrossWindowHover(
      request.previewSessionId,
      session,
      pointer,
      hit,
    )

    // While hovering a target, the native panel is hidden via alpha
    // override (alphaOverride: 0) — see comment block below. The bounds
    // we send still need to be sane, so use the lifted bounds (panel
    // would be there if it were visible). The visible drop preview is
    // the *target window's renderer-side phantom slot*, which renders
    // an inactive-styled tab matching where the dropped tab will
    // actually land. This is the cross-window equivalent of "dragging
    // an unselected tab" — the source's selected-tab snapshot is
    // intentionally suppressed because it would misrepresent the drop
    // outcome (the dropped tab joins as a background tab; the target
    // window's currently-active tab keeps focus).
    const nextPanelBounds = liftedPanelBounds

    if (directive === 'idle' || directive === 'leave') {
      // Lifted, no target hovered (or just stopped hovering one) — keep
      // the prewarmed window following the cursor so a release-outside
      // commits at the right visual position. We catch up the prewarmed
      // window on `leave` too because we paused tracking it during the
      // hover and the cursor likely traveled meaningfully in between.
      targetWindow.setBounds({
        ...bounds,
        x: Math.round(pointer.x - session.targetWindowOffset.x),
        y: Math.round(pointer.y - session.targetWindowOffset.y),
      })
    }
    session.lastPointer = pointer
    session.lastPreviewBounds = nextPanelBounds

    if (directive === 'enter') {
      // Hide the native panel — phantom slot in the target's strip is
      // the visual owner of the drop preview. Sticky alpha (the native
      // bridge merges last-payload) keeps the panel hidden across
      // subsequent sliding-phase updates without re-sending the field.
      tearOutPreviewBridge.updatePreview(request.previewSessionId, {
        appearance: getSessionAppearance(session),
        bounds: liftedPanelBounds,
        debugTuning: getTabTearOutDebugConfig(),
        debugRunId: session.debugRunId,
        pointer: pointer,
        alphaOverride: 0,
      })
    } else if (directive === 'leave') {
      // Restore the panel to its lifted appearance. The panel was never
      // unlifted (we kept it in lift-phase the whole time and just hid
      // it via alpha), so we don't need `beginLift` here — just the
      // bounds + alpha restore.
      tearOutPreviewBridge.updatePreview(request.previewSessionId, {
        appearance: getSessionAppearance(session),
        bounds: liftedPanelBounds,
        debugTuning: getTabTearOutDebugConfig(),
        debugRunId: session.debugRunId,
        pointer: pointer,
        alphaOverride: 1,
      })
    } else if (directive === 'sliding') {
      // Panel is hidden; do nothing native. The phantom slot in the
      // target's strip handles all visible motion via framer-motion's
      // layout animation when insertion-index changes (fired from
      // applyCrossWindowHover above).
    } else {
      // `idle`: standard lifted-follow update.
      tearOutPreviewBridge.updatePreview(request.previewSessionId, {
        appearance: getSessionAppearance(session),
        bounds: liftedPanelBounds,
        debugTuning: getTabTearOutDebugConfig(),
        debugRunId: session.debugRunId,
        pointer: pointer,
      })
    }
  })

  ipcMain.handle(TEAROUT_PREVIEW_BEGIN_LIFT_CHANNEL, (_event, request: BeginTearOutPreviewLiftRequest) => {
    const session = tearOutPreviewSessions.get(request.previewSessionId)
    if (!session) {
      return false
    }
    // Tactile cue: tab is leaving the strip. `levelChange` is the
    // sharpest pattern NSHapticFeedbackManager exposes (mirrors the
    // `return-to-docked` haptic below so the lift-out and re-dock pair
    // feel symmetric on the trackpad).
    tearOutPreviewBridge.performHapticFeedback('levelChange')
    return tearOutPreviewBridge.beginLift(request.previewSessionId)
  })

  ipcMain.handle(
    TEAROUT_PREVIEW_RETURN_TO_DOCKED_CHANNEL,
    (_event, request: ReturnTearOutToDockedReplicaRequest) => {
      const session = tearOutPreviewSessions.get(request.previewSessionId)
      if (!session) {
        return false
      }
      // Source-band priority: re-entering the source's strip cancels any
      // active cross-window hover so the phantom slot in the previous
      // target window collapses immediately.
      if (session.crossWindowHover) {
        clearCrossWindowHover(request.previewSessionId, session)
      }
      const dockedBounds = getDockedReplicaBoundsForReorder(
        request.pointer,
        session.tabRect,
        session.dockedReplicaPointerOffset,
        session.isActive,
        session.orientation,
      )
      session.lastPointer = request.pointer
      session.lastPreviewBounds = dockedBounds
      // Tactile cue: tab is snapping back into the strip — symmetric
      // pair with the `begin-lift` haptic above so the in/out gesture
      // reads as a single connected motion on the trackpad.
      tearOutPreviewBridge.performHapticFeedback('levelChange')
      return tearOutPreviewBridge.returnToDockedReplica(request.previewSessionId, {
        alphaOverride: request.alphaOverride,
        appearance: getSessionAppearance(session),
        bounds: dockedBounds,
      })
    },
  )

  ipcMain.handle(TEAROUT_PREVIEW_CANCEL_CHANNEL, (_event, request: CancelTearOutPreviewRequest) => {
    const session = tearOutPreviewSessions.get(request.previewSessionId)
    const cancelMode = (request as CancelTearOutPreviewRequest & { mode?: 'cancel' | 'discard' }).mode
    if (session && session.crossWindowHover) {
      // Snap the phantom slot closed before the panel snaps back into
      // the source so the user does not see two stale insertion gaps.
      clearCrossWindowHover(request.previewSessionId, session)
    }
    return cleanupPreviewSession(
      request.previewSessionId,
      undefined,
      cancelMode === 'discard' ? 'discard' : 'cancel',
    )
  })

  ipcMain.handle(
    TEAROUT_PREVIEW_GET_SPLIT_INTENT_CHANNEL,
    (_event, request: GetTearOutSplitIntentRequest): 'left' | 'right' | null => {
      return tearOutPreviewBridge.getSplitDropZoneIntent(request.previewSessionId)
    },
  )

  ipcMain.handle(TEAROUT_PREVIEW_COMMIT_CHANNEL, (_event, request: CommitTearOutPreviewRequest) => {
    const session = tearOutPreviewSessions.get(request.previewSessionId)
    if (!session) {
      throw new Error(`No tear-out preview session found for commit: ${request.previewSessionId}`)
    }

    // Cross-window drop: if the cursor was over an existing same-profile
    // window's tab bar at release, route the adoption to *that* window
    // and discard the prewarmed new window. Otherwise the legacy path
    // commits into the prewarmed window as today.
    const crossWindowHover = session.crossWindowHover
    if (crossWindowHover) {
      const adoptingWindow = BrowserWindow.fromId(crossWindowHover.targetWindowId)
      if (adoptingWindow && !adoptingWindow.isDestroyed()) {
        session.closeSourceWindow = request.closeSourceWindow
        session.committedCrossWindow = { adoptingWindowId: adoptingWindow.id }
        // Clear hover so a stray late update does not fire a leave event
        // back into the (about-to-adopt) target window.
        session.crossWindowHover = null
        sessionToHoveredTargetWindowId.delete(request.previewSessionId)
        pendingAdoptions.set(adoptingWindow.id, {
          chatTransfer: request.chatTransfer,
          group: request.group ?? session.group,
          layout: request.layout,
          previewSessionId: request.previewSessionId,
          sourceRevision: request.sourceRevision,
          tab: request.tab ?? session.tab,
          tabs: request.tabs,
          transferToken: request.transferToken,
          // The hover hit-test yields an entry-aligned index (split rows
          // publish one slot); adoption addresses tab-strip indexes.
          insertionIndex: crossWindowHover.tabInsertionIndex,
        })
        armAdoptAckFallback(request.previewSessionId, session, adoptingWindow.id)
        adoptingWindow.webContents.send(TEAROUT_PENDING_AVAILABLE_EVENT, {
          previewSessionId: request.previewSessionId,
        })
        const commitPayload: TearOutTargetCommitEvent = {
          group: request.group ?? session.group,
          previewSessionId: request.previewSessionId,
          insertionIndex: crossWindowHover.insertionIndex,
        }
        publishTearOutTargetPresentation(adoptingWindow, {
          action: 'commit',
          ...commitPayload,
        })

        // Decommission the prewarmed window — we are not committing into
        // it. The cleanup happens up front because we no longer need it
        // and want to free its renderer process. The native preview
        // panel keeps its current bounds (already snapped onto the
        // target slot during the last `update`) until the target
        // renderer fires `markTabTearOutTargetAdopted`, at which point
        // the adopted-channel handler tears the panel down.
        const prewarmed = session.targetWindow
        prewarmedTargetWindowIds.delete(prewarmed.id)
        if (!prewarmed.isDestroyed()) {
          prewarmed.close()
        }
        return
      }
      // The hovered window vanished between hit-test and release; fall
      // through to the legacy prewarmed-window path so the user does not
      // lose the dragged tab.
    }

    const targetWindow = session.targetWindow
    if (targetWindow.isDestroyed()) {
      cleanupPreviewSession(request.previewSessionId, targetWindow.id)
      throw new Error(`Tear-out target window was destroyed before commit: ${request.previewSessionId}`)
    }

    session.closeSourceWindow = request.closeSourceWindow
    prewarmedTargetWindowIds.delete(targetWindow.id)
    pendingAdoptions.set(targetWindow.id, {
      chatTransfer: request.chatTransfer,
      group: request.group ?? session.group,
      layout: request.layout,
      previewSessionId: request.previewSessionId,
      sourceRevision: request.sourceRevision,
      tab: request.tab ?? session.tab,
      tabs: request.tabs,
      transferToken: request.transferToken,
    })
    armAdoptAckFallback(request.previewSessionId, session, targetWindow.id)
    targetWindow.webContents.send(TEAROUT_PENDING_AVAILABLE_EVENT, {
      previewSessionId: request.previewSessionId,
    })
  })

  ipcMain.handle(TEAROUT_TARGET_ADOPTED_CHANNEL, (event, request: TargetTearOutAdoptedRequest) => {
    const adoptingWindow = BrowserWindow.fromWebContents(event.sender)
    if (!adoptingWindow || adoptingWindow.isDestroyed()) return
    const pending = pendingAdoptions.get(adoptingWindow.id) ?? null
    if (
      !pending ||
      pending.previewSessionId !== request.previewSessionId ||
      pending.transferToken !== request.transferToken
    ) return

    const session = tearOutPreviewSessions.get(request.previewSessionId)
    if (!session) {
      pendingAdoptions.delete(adoptingWindow.id)
      if (request.previewSessionId.startsWith('external:')) {
        if (!adoptingWindow.isVisible()) {
          adoptingWindow.show()
        }
      }
      return
    }
    const expectedAdoptingWindowId = session.committedCrossWindow?.adoptingWindowId
      ?? session.targetWindow.id
    if (adoptingWindow.id !== expectedAdoptingWindowId) return
    pendingAdoptions.delete(adoptingWindow.id)
    if (session.adoptAckTimeoutId !== undefined) {
      clearTimeout(session.adoptAckTimeoutId)
      session.adoptAckTimeoutId = undefined
    }

    if (session.committedCrossWindow) {
      // Cross-window adoption: the prewarmed `targetWindow` was already
      // closed at commit time; nothing to show. The native panel fades
      // out via cleanupPreviewSession → endPreview, cross-fading into
      // the just-adopted tab's slot in the existing target window.
      cleanupPreviewSession(request.previewSessionId, undefined, 'commit')
      const sourceWindow = BrowserWindow.fromId(session.sourceWindowId)
      if (session.closeSourceWindow && sourceWindow && !sourceWindow.isDestroyed()) {
        sourceWindow.close()
      }
      return
    }

    const targetWindow = session.targetWindow
    if (!targetWindow.isDestroyed()) {
      targetWindow.showInactive()
    }
    cleanupPreviewSession(request.previewSessionId, undefined, 'commit')

    const sourceWindow = BrowserWindow.fromId(session.sourceWindowId)
    if (session.closeSourceWindow && sourceWindow && !sourceWindow.isDestroyed()) {
      sourceWindow.close()
    }
  })

  ipcMain.handle(TEAROUT_CONSUME_PENDING_CHANNEL, (event): PendingTearOutAdoption | null => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) {
      return null
    }

    prewarmedTargetWindowIds.delete(window.id)
    // Peeking is intentional: renderer adoption can fail after reading the
    // payload. Keep it available until the target sends the owner-checked
    // adopted acknowledgement, so the timeout can still return the exact
    // transfer to the source window instead of losing it on first read.
    return pendingAdoptions.get(window.id) ?? null
  })

  ipcMain.on(TEAROUT_HAS_PENDING_CHANNEL, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    event.returnValue = window
      ? (pendingAdoptions.has(window.id) || prewarmedTargetWindowIds.has(window.id))
      : false
  })
}
