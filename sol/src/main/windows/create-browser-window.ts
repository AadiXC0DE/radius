import {
  BrowserWindow,
  type BrowserWindowConstructorOptions,
  type Rectangle,
} from 'electron'
import { join } from 'path'
import { is } from '@electron-toolkit/utils'
import {
  buildBrowserWindowOptions,
  keepTrafficLightsVisibleInFullscreen,
} from '@main/windows/browser-window-options'
import { resolveInitialBrowserWindowState } from '@main/windows/window-session-state'
import { getNativeSettingsPreferences } from '@main/features/settings/settings-preferences-store'
import {
  assignTabSessionWindowId,
  releaseTabSessionWindowId,
  readTabSessionSnapshot,
  readTabSessionWindowState,
} from '@main/features/tabs/tab-session-store'
import {
  addHostWindowClosedBreadcrumb,
  captureHostWindowLoadFailure,
  captureHostWindowRenderProcessGone,
} from '@main/lib/observability/sentry-platform'
import {
  TAB_SESSION_INITIAL_ARGUMENT,
  TAB_SESSION_INITIAL_ARGUMENT_MAX_BYTES,
  type BrowserShellTabSessionSnapshot,
} from '@shared/tabs/tab-session'

interface CreateBrowserWindowOptions {
  bounds?: Rectangle
  show?: boolean
  partition?: string
  profileId?: string
  browserTabSessionWindow?: BrowserShellTabSessionSnapshot
  tabSessionWindowId?: string
  onClosed?: (windowId: number, details: { tabSessionWindowId: string | null }) => void
  beforeLoad?: (window: BrowserWindow) => void
}

type NativeBrowserTabSnapshot = {
  id: number
  index?: number
  highlighted?: boolean
  groupId?: number
  pinned?: boolean
}

type NativeBrowserTabRestoreDiagnostics = {
  requestedTabCount?: number
  restoredTabCount?: number
  skippedTabCount?: number
  skippedGroupCount?: number
  skippedOpenerCount?: number
}

type BrowserWindowWithBrowserTabs = BrowserWindow & {
  getBrowserTabs?: () => NativeBrowserTabSnapshot[]
  getBrowserTabSessionRestoreDiagnostics?: () => NativeBrowserTabRestoreDiagnostics
  setBrowserTabPinned?: (tabId: number, pinned: boolean) => NativeBrowserTabSnapshot | null
}

type RendererLoadTarget =
  | { type: 'url'; value: string }
  | { type: 'file'; value: string }

const RENDERER_LOAD_RETRY_DELAYS_MS = [250, 1000] as const

export function buildWindowOptions(
  bounds?: Rectangle,
  show = true,
  additionalArguments: string[] = [],
  browserTabSessionWindow: BrowserShellTabSessionSnapshot | null = null,
  partition?: string,
): BrowserWindowConstructorOptions {
  // Read the persisted tab layout so the macOS traffic-light origin
  // is correct from the very first paint. The settings IPC also
  // re-applies the position at runtime when the user toggles the
  // preference (see `registerSettingsHandlers` in `main/index.ts`).
  const layout = getNativeSettingsPreferences().tabLayout
  return buildBrowserWindowOptions(
    bounds,
    join(__dirname, '../preload/preload.js'),
    show,
    layout,
    additionalArguments,
    browserTabSessionWindow,
    partition,
  )
}

function initialTabSessionArguments(snapshot: BrowserShellTabSessionSnapshot | null): string[] {
  if (!snapshot) return []
  const payload = JSON.stringify(snapshot)
  if (Buffer.byteLength(payload, 'utf8') > TAB_SESSION_INITIAL_ARGUMENT_MAX_BYTES) return []
  const encoded = Buffer
    .from(payload, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/u, '')
  return [`${TAB_SESSION_INITIAL_ARGUMENT}${encoded}`]
}

function resolveRendererLoadTarget(): RendererLoadTarget {
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    return { type: 'url', value: process.env['ELECTRON_RENDERER_URL'] }
  }

  return { type: 'file', value: join(__dirname, '../renderer/index.html') }
}

function requestRendererLoad(window: BrowserWindow, target: RendererLoadTarget): Promise<void> {
  return target.type === 'url'
    ? window.loadURL(target.value)
    : window.loadFile(target.value)
}

function loadRenderer(window: BrowserWindow): void {
  const target = resolveRendererLoadTarget()
  let initialLoadError: unknown = null
  void requestRendererLoad(window, target).catch((error) => {
    initialLoadError = error
  })

  for (const delay of RENDERER_LOAD_RETRY_DELAYS_MS) {
    setTimeout(() => {
      if (window.isDestroyed()) return
      const currentURL = window.webContents.getURL()
      if (currentURL && currentURL !== 'about:blank') return

      const details: Record<string, unknown> = {
        target: target.value,
      }
      if (initialLoadError) {
        details.initialError = initialLoadError instanceof Error
          ? initialLoadError.message
          : String(initialLoadError)
      }
      console.warn('[browser-shell] host renderer remained blank after startup load; retrying', details)
      void requestRendererLoad(window, target).catch((error) => {
        console.error('[browser-shell] failed to retry host renderer load', error)
      })
    }, delay)
  }
}

function readNativeBrowserTabs(
  window: BrowserWindow,
): ReturnType<NonNullable<BrowserWindowWithBrowserTabs['getBrowserTabs']>> {
  const candidate = window as BrowserWindowWithBrowserTabs
  if (typeof candidate.getBrowserTabs !== 'function') return []
  try {
    return candidate.getBrowserTabs()
  } catch (error) {
    console.warn('[browser-shell] failed to inspect native browser tabs', error)
    return []
  }
}

function readNativeBrowserTabRestoreDiagnostics(
  window: BrowserWindow,
): NativeBrowserTabRestoreDiagnostics | null {
  const candidate = window as BrowserWindowWithBrowserTabs
  if (typeof candidate.getBrowserTabSessionRestoreDiagnostics !== 'function') return null
  try {
    const diagnostics = candidate.getBrowserTabSessionRestoreDiagnostics()
    return diagnostics && typeof diagnostics === 'object' ? diagnostics : null
  } catch (error) {
    console.warn('[browser-shell] failed to inspect native browser tab restore diagnostics', error)
    return null
  }
}

function readWebContentsDiagnostic<T>(read: () => T): T | null {
  try {
    return read()
  } catch {
    return null
  }
}

function syncNativeBrowserTabRestore(
  window: BrowserWindow,
  snapshot: BrowserShellTabSessionSnapshot | null,
): void {
  if (!snapshot?.tabs.length) return
  const candidate = window as BrowserWindowWithBrowserTabs
  const diagnostics = readNativeBrowserTabRestoreDiagnostics(window)
  if (
    diagnostics &&
    (
      (diagnostics.skippedTabCount ?? 0) > 0 ||
      (diagnostics.skippedGroupCount ?? 0) > 0 ||
      (diagnostics.skippedOpenerCount ?? 0) > 0
    )
  ) {
    console.warn('[browser-shell] native browser tab restore diagnostics', diagnostics)
  }
  const nativeTabs = readNativeBrowserTabs(window)
  if (nativeTabs.length === 0) return
  if (nativeTabs.length !== snapshot.tabs.length) {
    console.warn('[browser-shell] native browser tab restore count mismatch', {
      expected: snapshot.tabs.length,
      actual: nativeTabs.length,
    })
    return
  }
  if (typeof candidate.setBrowserTabPinned !== 'function') return
  for (const [index, nativeTab] of nativeTabs.entries()) {
    const expectedPinned = Boolean(snapshot.tabs[index]?.pinned)
    if (nativeTab.pinned === expectedPinned) continue
    const updated = candidate.setBrowserTabPinned(nativeTab.id, expectedPinned)
    if (!updated || updated.pinned !== expectedPinned) {
      console.warn('[browser-shell] failed to sync native browser tab pinned state', {
        tabId: nativeTab.id,
        expectedPinned,
      })
    }
  }
}

export function createBrowserWindow(options: CreateBrowserWindowOptions = {}): BrowserWindow {
  const {
    beforeLoad,
    bounds,
    browserTabSessionWindow,
    onClosed,
    partition,
    profileId,
    show = true,
    tabSessionWindowId,
  } = options
  const persistedWindowState = browserTabSessionWindow?.window
    ?? readTabSessionWindowState(profileId ?? null, tabSessionWindowId)
  const initialWindowState = resolveInitialBrowserWindowState(
    bounds,
    bounds ? null : persistedWindowState,
  )
  const initialTabSession = browserTabSessionWindow ?? (tabSessionWindowId
    ? readTabSessionSnapshot(profileId ?? null, tabSessionWindowId)
    : null)
  const window = new BrowserWindow(buildWindowOptions(
    initialWindowState.bounds,
    show,
    initialTabSessionArguments(initialTabSession),
    initialTabSession,
    partition,
  ))
  const windowId = window.id
  const { webContents } = window
  keepTrafficLightsVisibleInFullscreen(window)
  syncNativeBrowserTabRestore(window, initialTabSession)
  if (tabSessionWindowId) {
    assignTabSessionWindowId(window.id, tabSessionWindowId)
  }
  if (initialWindowState.fullscreen) {
    window.setFullScreen(true)
  } else if (initialWindowState.maximize) {
    window.maximize()
  }

  webContents.on('console-message', (_event, _level, message) => {
    console.log(message)
  })
  webContents.on('render-process-gone', (_event, details) => {
    console.error('[browser-shell] render-process-gone', JSON.stringify({
      ...details,
      profileId,
      windowId,
      webContentsId: webContents.id,
      url: readWebContentsDiagnostic(() => webContents.getURL()),
      title: readWebContentsDiagnostic(() => webContents.getTitle()),
      isCrashed: readWebContentsDiagnostic(() => webContents.isCrashed()),
    }))
    captureHostWindowRenderProcessGone(webContents, details, { profileId, windowId })
  })
  webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error(
      '[browser-shell] did-fail-load',
      JSON.stringify({
        profileId,
        errorCode,
        errorDescription,
        validatedURL,
      }),
    )
    captureHostWindowLoadFailure(webContents, {
      errorCode,
      errorDescription,
      profileId,
      validatedURL,
      windowId,
    })
  })
  window.on('closed', () => {
    console.error('[browser-shell] window closed')
    addHostWindowClosedBreadcrumb(webContents, { profileId, windowId })
    const closedTabSessionWindowId = releaseTabSessionWindowId(windowId)
    onClosed?.(windowId, { tabSessionWindowId: closedTabSessionWindowId })
  })

  beforeLoad?.(window)
  loadRenderer(window)
  return window
}
