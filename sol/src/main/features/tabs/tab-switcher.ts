import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, net, webContents as webContentsModule } from 'electron'

import {
  TAB_SWITCHER_END_CHANNEL,
  TAB_SWITCHER_INPUT_EVENT,
  TAB_SWITCHER_RESOLVE_FAVICON_CHANNEL,
  TAB_SWITCHER_SET_INDEX_CHANNEL,
  TAB_SWITCHER_START_CHANNEL,
  TAB_SWITCHER_UPDATE_CHANNEL,
  type TabSwitcherEndRequest,
  type TabSwitcherInputEvent,
  type TabSwitcherSetIndexRequest,
  type TabSwitcherStartRequest,
  type TabSwitcherUpdateRequest,
} from '@shared/tabs/tab-switcher'
import { createNativeTabSwitcherBridge } from '@main/features/tabs/native-tab-switcher-bridge'
import {
  findHostBrowserShellWindow,
  isBrowserShellWindow,
} from '@main/lib/browser-shell-windows'

interface SessionState {
  windowId: number
}

const switcherBridge = createNativeTabSwitcherBridge()
const activeSessions = new Map<string, SessionState>()
const wiredWebContents = new WeakSet<Electron.WebContents>()
let isCtrlSwitcherSessionActive = false

function getWindowContentBounds(window: BrowserWindow): Electron.Rectangle {
  return window.getContentBounds()
}

export function cleanupTabSwitcherSessionsForWindow(windowId: number): void {
  for (const [sessionId, state] of activeSessions) {
    if (state.windowId === windowId) {
      switcherBridge.endSession(sessionId)
      activeSessions.delete(sessionId)
    }
  }
}

export function registerTabSwitcherHandlers(): void {
  ipcMain.handle(
    TAB_SWITCHER_START_CHANNEL,
    (event, request: TabSwitcherStartRequest): boolean => {
      if (!switcherBridge.isAvailable()) {
        return false
      }
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) {
        return false
      }
      const handle = window.getNativeWindowHandle()
      const bounds = getWindowContentBounds(window)
      const ok = switcherBridge.startSession(request.sessionId, handle, {
        bounds,
        tabs: request.tabs,
        selectedIndex: request.selectedIndex,
      })
      if (ok) {
        activeSessions.set(request.sessionId, { windowId: window.id })
      }
      return ok
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_UPDATE_CHANNEL,
    (event, request: TabSwitcherUpdateRequest): boolean => {
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) {
        return false
      }
      const bounds = getWindowContentBounds(window)
      return switcherBridge.updateSession(request.sessionId, {
        bounds,
        tabs: request.tabs,
        selectedIndex: request.selectedIndex,
      })
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_SET_INDEX_CHANNEL,
    (_event, request: TabSwitcherSetIndexRequest): boolean => {
      return switcherBridge.setSelectedIndex(request.sessionId, request.selectedIndex)
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_END_CHANNEL,
    (_event, request: TabSwitcherEndRequest): boolean => {
      const ok = switcherBridge.endSession(request.sessionId)
      activeSessions.delete(request.sessionId)
      return ok
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_RESOLVE_FAVICON_CHANNEL,
    (_event, url: string): Promise<string | null> => {
      return resolveFaviconToDataUri(url)
    },
  )

  registerKeyForwarding()
  registerGlobalCtrlTabShortcut()
}

const faviconCache = new Map<string, string | null>()

function isExtensionResourceUrl(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'chrome-extension:'
  } catch {
    return false
  }
}

async function resolveExtensionImageToDataUri(url: string): Promise<string | null> {
  try {
    const response = await net.fetch(url)
    if (!response.ok) return null
    const contentType = response.headers.get('content-type') ?? ''
    if (contentType && !contentType.toLowerCase().startsWith('image/')) {
      return null
    }
    const buffer = Buffer.from(await response.arrayBuffer())
    const image = nativeImage.createFromBuffer(buffer)
    if (image.isEmpty()) return null
    return image.resize({ width: 18, height: 18 }).toDataURL()
  } catch {
    return null
  }
}

async function resolveFaviconToDataUri(url: string): Promise<string | null> {
  if (typeof url !== 'string' || url.length === 0) return Promise.resolve(null)
  if (url.startsWith('data:')) return Promise.resolve(url)
  if (faviconCache.has(url)) return Promise.resolve(faviconCache.get(url) ?? null)
  if (isExtensionResourceUrl(url)) {
    const dataUri = await resolveExtensionImageToDataUri(url)
    faviconCache.set(url, dataUri)
    return dataUri
  }

  // Remote favicon URLs must never be fetched from the Sol app process. The
  // renderer/contentview layer may resolve cached page favicon bytes via
  // WebContents-scoped Chromium state; this legacy URL resolver only preserves
  // data URI passthrough and negative-caches remote URLs.
  faviconCache.set(url, null)
  return Promise.resolve(null)
}

function registerGlobalCtrlTabShortcut(): void {
  const handle = (shiftKey: boolean) => {
    const target = findHostBrowserShellWindow()
    if (!target) return

    // Bring the host BrowserWindow's webContents into focus so the eventual
    // Ctrl release (keyUp) is delivered via before-input-event on the host
    // webContents. Embedded <contentview> tabs are compositor-native and
    // don't surface as real WebContents, so their keystrokes never reach
    // before-input-event.
    if (!isCtrlSwitcherSessionActive) {
      try {
        target.focus()
        target.webContents.focus()
      } catch {
        // Best effort.
      }
      isCtrlSwitcherSessionActive = true
    }

    target.webContents.send(TAB_SWITCHER_INPUT_EVENT, { kind: 'advance', shiftKey })
  }

  const updateRegistration = () => {
    const focused = BrowserWindow.getFocusedWindow()
    const shouldRegister = !!(focused && isBrowserShellWindow(focused.id))
    if (shouldRegister) {
      if (!globalShortcut.isRegistered('Control+Tab')) {
        globalShortcut.register('Control+Tab', () => handle(false))
      }
      if (!globalShortcut.isRegistered('Control+Shift+Tab')) {
        globalShortcut.register('Control+Shift+Tab', () => handle(true))
      }
    } else {
      globalShortcut.unregister('Control+Tab')
      globalShortcut.unregister('Control+Shift+Tab')
    }
  }

  app.on('browser-window-focus', updateRegistration)
  app.on('browser-window-blur', updateRegistration)
  app.on('will-quit', () => {
    globalShortcut.unregister('Control+Tab')
    globalShortcut.unregister('Control+Shift+Tab')
  })
  // Run once in case a window is already focused.
  updateRegistration()
}

function dispatchTabSwitcherInput(event: TabSwitcherInputEvent): boolean {
  const target = findHostBrowserShellWindow()
  if (!target) return false
  target.webContents.send(TAB_SWITCHER_INPUT_EVENT, event)
  return true
}

function attachInputListener(webContents: Electron.WebContents): void {
  if (wiredWebContents.has(webContents)) {
    return
  }
  wiredWebContents.add(webContents)

  webContents.on('before-input-event', (inputEvent, input) => {
    const isControlKey = input.key === 'Control'
    const eventType = input.type

    // The Tab keydown is handled exclusively by the globalShortcut
    // registration in registerGlobalCtrlTabShortcut() — embedded contentview
    // tabs don't surface as real WebContents so before-input-event can't see
    // their keystrokes. before-input-event is still used for the Control
    // keyUp because the global shortcut handler refocuses the host
    // BrowserWindow's webContents on first advance.
    if (isControlKey && eventType === 'keyUp' && isCtrlSwitcherSessionActive) {
      isCtrlSwitcherSessionActive = false
      dispatchTabSwitcherInput({ kind: 'commit' })
      return
    }

    if (input.key === 'Escape' && eventType === 'keyDown' && isCtrlSwitcherSessionActive) {
      inputEvent.preventDefault()
      isCtrlSwitcherSessionActive = false
      dispatchTabSwitcherInput({ kind: 'cancel' })
    }
  })
}

function registerKeyForwarding(): void {
  for (const wc of webContentsModule.getAllWebContents()) {
    attachInputListener(wc)
  }
  app.on('web-contents-created', (_event, wc) => {
    attachInputListener(wc)
  })
}
