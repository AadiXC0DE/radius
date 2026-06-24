import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, net, webContents as webContentsModule } from 'electron'
// #region DEBUG
import { appendFileSync, mkdirSync } from 'fs'
// #endregion DEBUG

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
let ctrlSwitcherOwnerWindowId: number | null = null
let ctrlSwitcherOwnerWebContentsId: number | null = null

// #region DEBUG
const TAB_SWITCHER_DEBUG_LOG_CHANNEL = 'browser-shell:tab-switcher:debug-log'
const TAB_SWITCHER_DEBUG_LOG_DIR = '/Users/dev/inspector-monorepo/.claude'
const TAB_SWITCHER_DEBUG_LOG_PATH = '/Users/dev/inspector-monorepo/.claude/debug.log'
let debugCtrlSwitcherSequence = 0

function debugNow(): string {
  return new Date().toISOString()
}

function debugError(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error)
}

function debugBrowserWindowSummary(window: BrowserWindow | null | undefined) {
  return window && !window.isDestroyed()
    ? {
        destroyed: false,
        focused: window.isFocused(),
        id: window.id,
        visible: window.isVisible(),
        webContentsId: window.webContents.id,
      }
    : {
        destroyed: window?.isDestroyed() ?? null,
        focused: null,
        id: window?.id ?? null,
        visible: null,
        webContentsId: null,
      }
}

function debugActiveSessionsSummary() {
  return Array.from(activeSessions.entries()).map(([sessionId, state]) => ({
    sessionId,
    windowId: state.windowId,
  }))
}

function appendTabSwitcherDebugLog(
  hypothesis: string,
  event: string,
  data: Record<string, unknown> = {},
): void {
  try {
    mkdirSync(TAB_SWITCHER_DEBUG_LOG_DIR, { recursive: true })
    appendFileSync(
      TAB_SWITCHER_DEBUG_LOG_PATH,
      `${debugNow()} [DEBUG ${hypothesis}] main.${event} ${JSON.stringify({
        ctrlActive: isCtrlSwitcherSessionActive,
        ownerWebContentsId: ctrlSwitcherOwnerWebContentsId,
        ownerWindowId: ctrlSwitcherOwnerWindowId,
        sequence: debugCtrlSwitcherSequence,
        ...data,
      })}\n`,
      'utf8',
    )
  } catch {
    // Debug logging must never affect the tab switcher.
  }
}
// #endregion DEBUG

function getWindowContentBounds(window: BrowserWindow): Electron.Rectangle {
  return window.getContentBounds()
}

function getCtrlSwitcherOwnerWindow(): BrowserWindow | null {
  if (ctrlSwitcherOwnerWindowId === null) return null
  const owner = BrowserWindow.fromId(ctrlSwitcherOwnerWindowId)
  if (!owner || owner.isDestroyed()) return null
  return owner
}

function clearCtrlSwitcherOwner(): void {
  ctrlSwitcherOwnerWindowId = null
  ctrlSwitcherOwnerWebContentsId = null
}

export function cleanupTabSwitcherSessionsForWindow(windowId: number): void {
  // #region DEBUG
  appendTabSwitcherDebugLog('H4', 'cleanupSessionsForWindow.enter', {
    activeSessions: debugActiveSessionsSummary(),
    windowId,
  })
  // #endregion DEBUG
  for (const [sessionId, state] of activeSessions) {
    if (state.windowId === windowId) {
      const ok = switcherBridge.endSession(sessionId)
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'cleanupSessionsForWindow.endSession', {
        ok,
        sessionId,
        windowId,
      })
      // #endregion DEBUG
      activeSessions.delete(sessionId)
    }
  }
}

export function registerTabSwitcherHandlers(): void {
  // #region DEBUG
  ipcMain.handle(
    TAB_SWITCHER_DEBUG_LOG_CHANNEL,
    (event, entry: {
      hypothesis?: string
      event?: string
      data?: Record<string, unknown>
    } | undefined): void => {
      const senderWindow = BrowserWindow.fromWebContents(event.sender)
      appendTabSwitcherDebugLog(entry?.hypothesis ?? 'H?', `renderer.${entry?.event ?? 'unknown'}`, {
        ...(entry?.data ?? {}),
        senderWebContentsId: event.sender.id,
        senderWindow: debugBrowserWindowSummary(senderWindow),
      })
    },
  )
  // #endregion DEBUG

  ipcMain.handle(
    TAB_SWITCHER_START_CHANNEL,
    (event, request: TabSwitcherStartRequest): boolean => {
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.start.enter', {
        activeSessions: debugActiveSessionsSummary(),
        requestSessionId: request.sessionId,
        selectedIndex: request.selectedIndex,
        senderWebContentsId: event.sender.id,
        tabCount: request.tabs.length,
      })
      // #endregion DEBUG
      if (!switcherBridge.isAvailable()) {
        // #region DEBUG
        appendTabSwitcherDebugLog('H4', 'ipc.start.unavailable', {
          requestSessionId: request.sessionId,
        })
        // #endregion DEBUG
        return false
      }
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) {
        // #region DEBUG
        appendTabSwitcherDebugLog('H3', 'ipc.start.noWindow', {
          requestSessionId: request.sessionId,
          senderWebContentsId: event.sender.id,
        })
        // #endregion DEBUG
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
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.start.result', {
        activeSessions: debugActiveSessionsSummary(),
        bounds,
        ok,
        requestSessionId: request.sessionId,
        senderWebContentsId: event.sender.id,
        window: debugBrowserWindowSummary(window),
      })
      // #endregion DEBUG
      return ok
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_UPDATE_CHANNEL,
    (event, request: TabSwitcherUpdateRequest): boolean => {
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.update.enter', {
        requestSessionId: request.sessionId,
        selectedIndex: request.selectedIndex,
        senderWebContentsId: event.sender.id,
        tabCount: request.tabs.length,
      })
      // #endregion DEBUG
      const window = BrowserWindow.fromWebContents(event.sender)
      if (!window) {
        // #region DEBUG
        appendTabSwitcherDebugLog('H3', 'ipc.update.noWindow', {
          requestSessionId: request.sessionId,
          senderWebContentsId: event.sender.id,
        })
        // #endregion DEBUG
        return false
      }
      const bounds = getWindowContentBounds(window)
      const ok = switcherBridge.updateSession(request.sessionId, {
        bounds,
        tabs: request.tabs,
        selectedIndex: request.selectedIndex,
      })
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.update.result', {
        bounds,
        ok,
        requestSessionId: request.sessionId,
        window: debugBrowserWindowSummary(window),
      })
      // #endregion DEBUG
      return ok
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_SET_INDEX_CHANNEL,
    (_event, request: TabSwitcherSetIndexRequest): boolean => {
      // #region DEBUG
      appendTabSwitcherDebugLog('H2', 'ipc.setIndex.enter', {
        requestSessionId: request.sessionId,
        selectedIndex: request.selectedIndex,
      })
      // #endregion DEBUG
      const ok = switcherBridge.setSelectedIndex(request.sessionId, request.selectedIndex)
      // #region DEBUG
      appendTabSwitcherDebugLog('H2', 'ipc.setIndex.result', {
        ok,
        requestSessionId: request.sessionId,
        selectedIndex: request.selectedIndex,
      })
      // #endregion DEBUG
      return ok
    },
  )

  ipcMain.handle(
    TAB_SWITCHER_END_CHANNEL,
    (_event, request: TabSwitcherEndRequest): boolean => {
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.end.enter', {
        activeSessions: debugActiveSessionsSummary(),
        requestSessionId: request.sessionId,
      })
      // #endregion DEBUG
      const ok = switcherBridge.endSession(request.sessionId)
      activeSessions.delete(request.sessionId)
      // #region DEBUG
      appendTabSwitcherDebugLog('H4', 'ipc.end.result', {
        activeSessions: debugActiveSessionsSummary(),
        ok,
        requestSessionId: request.sessionId,
      })
      // #endregion DEBUG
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
    // #region DEBUG
    appendTabSwitcherDebugLog('H1', 'shortcut.handle.enter', {
      focusedWindow: debugBrowserWindowSummary(BrowserWindow.getFocusedWindow()),
      shiftKey,
      target: debugBrowserWindowSummary(target),
    })
    // #endregion DEBUG
    if (!target) {
      // #region DEBUG
      appendTabSwitcherDebugLog('H3', 'shortcut.handle.noTarget', { shiftKey })
      // #endregion DEBUG
      return
    }

    // Bring the host BrowserWindow's webContents into focus so the eventual
    // Ctrl release (keyUp) is delivered via before-input-event on the host
    // webContents. Embedded <contentview> tabs are compositor-native and
    // don't surface as real WebContents, so their keystrokes never reach
    // before-input-event.
    if (!isCtrlSwitcherSessionActive) {
      // #region DEBUG
      debugCtrlSwitcherSequence += 1
      appendTabSwitcherDebugLog('H1', 'shortcut.handle.activateChord', {
        shiftKey,
        target: debugBrowserWindowSummary(target),
      })
      // #endregion DEBUG
      ctrlSwitcherOwnerWindowId = target.id
      ctrlSwitcherOwnerWebContentsId = target.webContents.id
      try {
        target.focus()
        target.webContents.focus()
        // #region DEBUG
        appendTabSwitcherDebugLog('H1', 'shortcut.handle.focusedHost', {
          target: debugBrowserWindowSummary(target),
        })
        // #endregion DEBUG
      } catch (error) {
        // #region DEBUG
        appendTabSwitcherDebugLog('H1', 'shortcut.handle.focusHostFailed', {
          error: debugError(error),
          target: debugBrowserWindowSummary(target),
        })
        // #endregion DEBUG
        // Best effort.
      }
      isCtrlSwitcherSessionActive = true
    }

    target.webContents.send(TAB_SWITCHER_INPUT_EVENT, { kind: 'advance', shiftKey })
    // #region DEBUG
    appendTabSwitcherDebugLog('H2', 'shortcut.handle.sentAdvance', {
      shiftKey,
      target: debugBrowserWindowSummary(target),
    })
    // #endregion DEBUG
  }

  const updateRegistration = () => {
    const focused = BrowserWindow.getFocusedWindow()
    const shouldRegister = !!(focused && isBrowserShellWindow(focused.id))
    // #region DEBUG
    appendTabSwitcherDebugLog('H1', 'shortcut.registration.update', {
      focusedWindow: debugBrowserWindowSummary(focused),
      shouldRegister,
    })
    // #endregion DEBUG
    if (shouldRegister) {
      if (!globalShortcut.isRegistered('Control+Tab')) {
        globalShortcut.register('Control+Tab', () => handle(false))
      }
      if (!globalShortcut.isRegistered('Control+Shift+Tab')) {
        globalShortcut.register('Control+Shift+Tab', () => handle(true))
      }
    } else {
      if (isCtrlSwitcherSessionActive) {
        const owner = getCtrlSwitcherOwnerWindow()
        isCtrlSwitcherSessionActive = false
        // #region DEBUG
        appendTabSwitcherDebugLog('H1', 'shortcut.registration.commitOnFocusLoss', {
          focusedWindow: debugBrowserWindowSummary(focused),
          owner: debugBrowserWindowSummary(owner),
        })
        // #endregion DEBUG
        const sent = dispatchTabSwitcherInput({ kind: 'commit' }, owner)
        // #region DEBUG
        appendTabSwitcherDebugLog('H1', 'shortcut.registration.commitOnFocusLossResult', {
          sent,
        })
        // #endregion DEBUG
        clearCtrlSwitcherOwner()
      }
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

function dispatchTabSwitcherInput(
  event: TabSwitcherInputEvent,
  preferredTarget?: BrowserWindow | null,
): boolean {
  const target =
    preferredTarget && !preferredTarget.isDestroyed()
      ? preferredTarget
      : findHostBrowserShellWindow()
  // #region DEBUG
  appendTabSwitcherDebugLog(event.kind === 'commit' ? 'H3' : 'H2', 'dispatchInput.enter', {
    event,
    focusedWindow: debugBrowserWindowSummary(BrowserWindow.getFocusedWindow()),
    preferredTarget: debugBrowserWindowSummary(preferredTarget),
    target: debugBrowserWindowSummary(target),
  })
  // #endregion DEBUG
  if (!target) {
    // #region DEBUG
    appendTabSwitcherDebugLog('H3', 'dispatchInput.noTarget', { event })
    // #endregion DEBUG
    return false
  }
  target.webContents.send(TAB_SWITCHER_INPUT_EVENT, event)
  // #region DEBUG
  appendTabSwitcherDebugLog(event.kind === 'commit' ? 'H3' : 'H2', 'dispatchInput.sent', {
    event,
    target: debugBrowserWindowSummary(target),
  })
  // #endregion DEBUG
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
    // #region DEBUG
    if (
      (isControlKey && eventType === 'keyUp') ||
      (input.key === 'Escape' && eventType === 'keyDown') ||
      (input.key === 'Tab' && eventType === 'keyDown' && input.control)
    ) {
      appendTabSwitcherDebugLog('H1', 'beforeInput.relevant', {
        alt: input.alt,
        code: input.code,
        control: input.control,
        eventType,
        isAutoRepeat: input.isAutoRepeat,
        key: input.key,
        meta: input.meta,
        shift: input.shift,
        webContentsId: webContents.id,
        window: debugBrowserWindowSummary(BrowserWindow.fromWebContents(webContents)),
      })
    }
    // #endregion DEBUG

    // The Tab keydown is handled exclusively by the globalShortcut
    // registration in registerGlobalCtrlTabShortcut() — embedded contentview
    // tabs don't surface as real WebContents so before-input-event can't see
    // their keystrokes. before-input-event is still used for the Control
    // keyUp because the global shortcut handler refocuses the host
    // BrowserWindow's webContents on first advance.
    if (isControlKey && eventType === 'keyUp' && isCtrlSwitcherSessionActive) {
      const owner = getCtrlSwitcherOwnerWindow()
      isCtrlSwitcherSessionActive = false
      // #region DEBUG
      appendTabSwitcherDebugLog('H1', 'beforeInput.controlKeyUpCommit', {
        owner: debugBrowserWindowSummary(owner),
        webContentsId: webContents.id,
        window: debugBrowserWindowSummary(BrowserWindow.fromWebContents(webContents)),
      })
      // #endregion DEBUG
      dispatchTabSwitcherInput({ kind: 'commit' }, owner)
      clearCtrlSwitcherOwner()
      return
    }

    if (input.key === 'Escape' && eventType === 'keyDown' && isCtrlSwitcherSessionActive) {
      const owner = getCtrlSwitcherOwnerWindow()
      inputEvent.preventDefault()
      isCtrlSwitcherSessionActive = false
      // #region DEBUG
      appendTabSwitcherDebugLog('H1', 'beforeInput.escapeCancel', {
        owner: debugBrowserWindowSummary(owner),
        webContentsId: webContents.id,
        window: debugBrowserWindowSummary(BrowserWindow.fromWebContents(webContents)),
      })
      // #endregion DEBUG
      dispatchTabSwitcherInput({ kind: 'cancel' }, owner)
      clearCtrlSwitcherOwner()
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
