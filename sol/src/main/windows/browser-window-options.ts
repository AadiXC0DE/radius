import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Rectangle,
  WebPreferences,
} from 'electron'

import type { TabLayoutPreference } from '../../shared/settings/contracts.ts'
import type {
  BrowserShellContentViewHtmlFullscreenRequest,
} from '../../shared/window-controls/contracts.ts'
import type {
  BrowserShellPersistedNavigationHistory,
  BrowserShellTabSessionSnapshot,
} from '../../shared/tabs/tab-session.ts'
import {
  metadataWithSolCoreSurfaceInstanceForInternalPageUrl,
  resolveInternalPageAlias,
} from '../../shared/internal-pages/urls.ts'

/**
 * Per-layout macOS traffic-light positions. The lights live in the
 * native window chrome (positioned by AppKit, not the renderer), so
 * the offset has to round-trip through `BrowserWindow` rather than
 * CSS. Values are window-local top-left-origin pixels — same units
 * as `trafficLightPosition`.
 *
 * `top-of-window` matches Apple's natural placement for `hiddenInset`
 * title bars (close to Safari / Notes); the previous `y: 14` was a
 * hold-over that read visibly low against the tab strip. `sidebar`
 * pushes them down a few extra pixels so they sit level with the
 * profile pill / chevron row in the sidebar header instead of riding
 * above it.
 */
const TRAFFIC_LIGHT_POSITIONS: Record<TabLayoutPreference, { x: number; y: number }> = {
  'top-of-window': { x: 16, y: 13 },
  sidebar: { x: 16, y: 18 },
}

export const BROWSER_WINDOW_DEFAULT_SIZE = {
  width: 1280,
  height: 840,
  minWidth: 900,
  minHeight: 640,
} as const

type WithWindowButtonControls = BrowserWindow & {
  setWindowButtonPosition?: (position: { x: number; y: number } | null) => void
  setWindowButtonVisibility?: (visible: boolean) => void
}

const requestedTrafficLightVisibility = new WeakMap<BrowserWindow, boolean>()
const contentViewHtmlFullscreenState = new WeakMap<
  BrowserWindow,
  { webContentsId: number; enteredNativeFullscreen: boolean }
>()

type BrowserTabSessionWindowOptions = BrowserWindowConstructorOptions & {
  browserTabSessionWindow?: BrowserShellTabSessionSnapshot
  browserTabSessionOptions?: {
    allowPopups?: boolean
    allowChromeHistory?: boolean
    allowChromeSettings?: boolean
    allowChromeWebUI?: boolean
    maxTabs?: number
    partition?: string
  }
}

function resolveNavigationHistoryLoadUrls(
  navigationHistory: BrowserShellPersistedNavigationHistory | undefined,
): BrowserShellPersistedNavigationHistory | undefined {
  if (!navigationHistory) return undefined
  let changed = false
  const entries = navigationHistory.entries.map((entry) => {
    const url = resolveInternalPageAlias(entry.url)
    if (url === entry.url) return entry
    changed = true
    return { ...entry, url }
  })
  return changed ? { ...navigationHistory, entries } : navigationHistory
}

function resolveBrowserTabSessionWindowUrls(
  snapshot: BrowserShellTabSessionSnapshot | null,
): BrowserShellTabSessionSnapshot | null {
  if (!snapshot?.tabs.length) return snapshot

  let changed = false
  const tabs = snapshot.tabs.map((tab) => {
    const url = resolveInternalPageAlias(tab.url)
    const navigationHistory = resolveNavigationHistoryLoadUrls(tab.navigationHistory)
    const metadata = metadataWithSolCoreSurfaceInstanceForInternalPageUrl(tab.metadata, url)
    if (url === tab.url && navigationHistory === tab.navigationHistory && metadata === tab.metadata) return tab
    changed = true
    const nextTab: BrowserShellTabSessionSnapshot['tabs'][number] = {
      ...tab,
      url,
      ...(navigationHistory ? { navigationHistory } : {}),
    }
    if (metadata !== undefined) {
      nextTab.metadata = metadata
    } else {
      delete nextTab.metadata
    }
    return nextTab
  })

  return changed ? { ...snapshot, tabs } : snapshot
}

export function getTrafficLightPositionForLayout(
  layout: TabLayoutPreference,
): { x: number; y: number } {
  return TRAFFIC_LIGHT_POSITIONS[layout] ?? TRAFFIC_LIGHT_POSITIONS['top-of-window']
}

/**
 * Push a fresh traffic-light position into a live `BrowserWindow`.
 * Used by the settings IPC handler so toggling Settings → Tabs →
 * Sidebar reflows the lights immediately, no relaunch required.
 */
export function applyTrafficLightPositionForLayout(
  window: BrowserWindow,
  layout: TabLayoutPreference,
): void {
  if (window.isDestroyed()) return
  const position = getTrafficLightPositionForLayout(layout)
  const candidate = window as WithWindowButtonControls
  if (typeof candidate.setWindowButtonPosition === 'function') {
    candidate.setWindowButtonPosition(position)
  }
}

function applyTrafficLightVisibility(
  window: BrowserWindow,
  visible: boolean,
): void {
  if (window.isDestroyed()) return
  const candidate = window as WithWindowButtonControls
  if (typeof candidate.setWindowButtonVisibility === 'function') {
    candidate.setWindowButtonVisibility(visible)
  }
}

export function setTrafficLightVisibility(
  window: BrowserWindow,
  visible: boolean,
): void {
  if (window.isDestroyed()) return
  requestedTrafficLightVisibility.set(window, visible)
  applyTrafficLightVisibility(window, window.isFullScreen() ? true : visible)
}

export function refreshTrafficLightVisibilityForFullscreenState(window: BrowserWindow): void {
  if (window.isDestroyed()) return
  const requestedVisibility = requestedTrafficLightVisibility.get(window) ?? true
  applyTrafficLightVisibility(window, window.isFullScreen() ? true : requestedVisibility)
}

export function keepTrafficLightsVisibleInFullscreen(window: BrowserWindow): void {
  window.on('enter-full-screen', () => {
    refreshTrafficLightVisibilityForFullscreenState(window)
  })
  window.on('leave-full-screen', () => {
    refreshTrafficLightVisibilityForFullscreenState(window)
  })
}

export function setContentViewHtmlFullscreen(
  window: BrowserWindow,
  request: BrowserShellContentViewHtmlFullscreenRequest,
): boolean {
  if (window.isDestroyed()) return false
  const webContentsId = Number(request?.webContentsId)
  if (!Number.isInteger(webContentsId) || webContentsId <= 0) return false

  if (request.fullscreen === true) {
    const existing = contentViewHtmlFullscreenState.get(window)
    let enteredNativeFullscreen = existing?.enteredNativeFullscreen === true
    if (!window.isFullScreen()) {
      window.setFullScreen(true)
      enteredNativeFullscreen = true
    }
    contentViewHtmlFullscreenState.set(window, {
      webContentsId,
      enteredNativeFullscreen,
    })
    return true
  }

  const existing = contentViewHtmlFullscreenState.get(window)
  if (!existing || existing.webContentsId !== webContentsId) return true

  contentViewHtmlFullscreenState.delete(window)
  if (existing.enteredNativeFullscreen) {
    window.setFullScreen(false)
  }
  return true
}

export function buildBrowserWindowOptions(
  bounds: Rectangle | undefined,
  preloadPath: string,
  show = true,
  layout: TabLayoutPreference = 'top-of-window',
  additionalArguments: string[] = [],
  browserTabSessionWindow: BrowserShellTabSessionSnapshot | null = null,
  partition?: string,
): BrowserWindowConstructorOptions {
  const resolvedBrowserTabSessionWindow = resolveBrowserTabSessionWindowUrls(browserTabSessionWindow)
  const disableWindowEffectsForResizeDebug =
    process.env.SOL_DISABLE_WINDOW_EFFECTS_FOR_RESIZE_DEBUG === '1'
  if (disableWindowEffectsForResizeDebug) {
    console.error('[CV][H4] SOL_DISABLE_WINDOW_EFFECTS_FOR_RESIZE_DEBUG enabled')
  }
  const options: BrowserTabSessionWindowOptions = {
    ...(bounds
      ? { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
      : {
          width: BROWSER_WINDOW_DEFAULT_SIZE.width,
          height: BROWSER_WINDOW_DEFAULT_SIZE.height,
        }),
    show,
    paintWhenInitiallyHidden: true,
    minWidth: BROWSER_WINDOW_DEFAULT_SIZE.minWidth,
    minHeight: BROWSER_WINDOW_DEFAULT_SIZE.minHeight,
    resizable: true,
    maximizable: true,
    fullscreenable: true,
    ...(disableWindowEffectsForResizeDebug
      ? { frame: true }
      : {
          titleBarStyle: 'hiddenInset' as const,
          trafficLightPosition: getTrafficLightPositionForLayout(layout),
        }),
    // Known limitation: the `transparent + vibrancy` combination below is
    // what gives the window its translucent macOS chrome / Liquid-Glass
    // aesthetic, but it also causes Chromium to PAUSE renderer paint
    // frames during NSWindow live-resize (the user-perceptible symptom
    // is that the chat panel + tab strip + chrome appear "stuck" at
    // their old position while the page content next to them keeps
    // tracking the window edge — because the embedded `<contentview>`
    // runs on a separate compositor that isn't gated by the host
    // window's alpha/vibrancy coordination). Removing `vibrancy:
    // 'under-window'` (and possibly `transparent: true`) restores
    // smooth resize at the cost of the translucent chrome look. We've
    // intentionally kept the aesthetic; resize freeze is by design.
    transparent: !disableWindowEffectsForResizeDebug,
    backgroundColor: disableWindowEffectsForResizeDebug ? '#24272d' : '#00000000',
    ...(disableWindowEffectsForResizeDebug
      ? {}
      : {
          vibrancy: 'under-window' as const,
          visualEffectState: 'followWindow' as const,
        }),
    webPreferences: {
      preload: preloadPath,
      ...(partition ? { partition } : {}),
      ...(additionalArguments.length > 0 ? { additionalArguments } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      contentviewTag: true,
      webviewTag: false,
    } as WebPreferences,
  }
  if (resolvedBrowserTabSessionWindow?.tabs.length) {
    options.browserTabSessionWindow = resolvedBrowserTabSessionWindow
    options.browserTabSessionOptions = {
      allowPopups: true,
      allowChromeHistory: true,
      allowChromeSettings: true,
      allowChromeWebUI: true,
      maxTabs: resolvedBrowserTabSessionWindow.tabs.length,
      ...(partition ? { partition } : {}),
    }
  }
  return options
}
