import type {
  BrowserWindow,
  BrowserWindowConstructorOptions,
  Rectangle,
  WebPreferences,
} from 'electron'

import type { TabLayoutPreference } from '../../shared/settings/contracts.ts'
import type { BrowserShellTabSessionSnapshot } from '../../shared/tabs/tab-session.ts'
import { resolveInternalPageAlias } from '../../shared/internal-pages/urls.ts'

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

export type BrowserWindowMode = 'browser' | 'auth'

export const BROWSER_WINDOW_DEFAULT_SIZE = {
  width: 1280,
  height: 840,
  minWidth: 900,
  minHeight: 640,
} as const

export const AUTH_WINDOW_DEFAULT_SIZE = {
  width: 1120,
  height: 760,
  minWidth: 1120,
  minHeight: 760,
} as const

type WithWindowButtonControls = BrowserWindow & {
  setWindowButtonPosition?: (position: { x: number; y: number } | null) => void
  setWindowButtonVisibility?: (visible: boolean) => void
}

const requestedTrafficLightVisibility = new WeakMap<BrowserWindow, boolean>()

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

function resolveBrowserTabSessionWindowUrls(
  snapshot: BrowserShellTabSessionSnapshot | null,
): BrowserShellTabSessionSnapshot | null {
  if (!snapshot?.tabs.length) return snapshot

  let changed = false
  const tabs = snapshot.tabs.map((tab) => {
    const url = resolveInternalPageAlias(tab.url)
    if (url === tab.url) return tab
    changed = true
    return { ...tab, url }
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

export function applyBrowserWindowMode(
  window: BrowserWindow,
  mode: BrowserWindowMode,
): void {
  if (window.isDestroyed()) return
  const size = mode === 'auth' ? AUTH_WINDOW_DEFAULT_SIZE : BROWSER_WINDOW_DEFAULT_SIZE
  window.setMinimumSize(size.minWidth, size.minHeight)
  if (mode === 'auth') {
    window.setSize(size.width, size.height, true)
    window.center()
  }
  window.setResizable(mode === 'browser')
  window.setMaximizable(mode === 'browser')
  window.setFullScreenable(mode === 'browser')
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

export function buildBrowserWindowOptions(
  bounds: Rectangle | undefined,
  preloadPath: string,
  show = true,
  layout: TabLayoutPreference = 'top-of-window',
  additionalArguments: string[] = [],
  browserTabSessionWindow: BrowserShellTabSessionSnapshot | null = null,
  partition?: string,
  mode: BrowserWindowMode = 'browser',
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
      : mode === 'auth'
        ? {
            width: AUTH_WINDOW_DEFAULT_SIZE.width,
            height: AUTH_WINDOW_DEFAULT_SIZE.height,
          }
        : {
            width: BROWSER_WINDOW_DEFAULT_SIZE.width,
            height: BROWSER_WINDOW_DEFAULT_SIZE.height,
          }),
    show,
    paintWhenInitiallyHidden: true,
    minWidth: mode === 'auth' ? AUTH_WINDOW_DEFAULT_SIZE.minWidth : BROWSER_WINDOW_DEFAULT_SIZE.minWidth,
    minHeight: mode === 'auth' ? AUTH_WINDOW_DEFAULT_SIZE.minHeight : BROWSER_WINDOW_DEFAULT_SIZE.minHeight,
    resizable: mode === 'browser',
    maximizable: mode === 'browser',
    fullscreenable: mode === 'browser',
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
