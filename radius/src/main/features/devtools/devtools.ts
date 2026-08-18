import { BrowserWindow, ipcMain } from 'electron'

import {
  DEVTOOLS_CLOSE_WINDOW_CHANNEL,
  DEVTOOLS_OPEN_WINDOW_CHANNEL,
  type DevToolsWindowRequest,
  type DevToolsWindowResponse,
} from '@shared/devtools/contracts'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

const devToolsWindowsByInspectedContentsId = new Map<number, BrowserWindow>()

function resolveProfileIdForWindow(window: BrowserWindow | null): string | null {
  const profileWindowManager = getProfileWindowManager()
  return window ? profileWindowManager.getWindowProfileId(window.id) : null
}

async function openDevToolsWindow(
  sourceWindow: BrowserWindow | null,
  request: DevToolsWindowRequest,
): Promise<DevToolsWindowResponse> {
  const inspectedWebContentsId = Number(request?.inspectedWebContentsId)
  if (!Number.isFinite(inspectedWebContentsId) || inspectedWebContentsId <= 0) {
    throw new Error('Invalid inspected WebContents id')
  }

  const existing = devToolsWindowsByInspectedContentsId.get(inspectedWebContentsId)
  if (existing && !existing.isDestroyed()) {
    existing.show()
    existing.focus()
    return {
      windowId: existing.id,
      devToolsWebContentsId: existing.webContents.id,
    }
  }

  const profileId = resolveProfileIdForWindow(sourceWindow)
  const profile = profileId ? getProfileRegistry().getProfile(profileId) : null
  const window = new BrowserWindow({
    width: 1040,
    height: 760,
    title: 'DevTools',
    show: true,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      partition: profile?.partition,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  })

  devToolsWindowsByInspectedContentsId.set(inspectedWebContentsId, window)
  window.once('closed', () => {
    if (devToolsWindowsByInspectedContentsId.get(inspectedWebContentsId) === window) {
      devToolsWindowsByInspectedContentsId.delete(inspectedWebContentsId)
    }
  })

  await window.loadURL('about:blank')
  return {
    windowId: window.id,
    devToolsWebContentsId: window.webContents.id,
  }
}

function closeDevToolsWindow(request: DevToolsWindowRequest): boolean {
  const inspectedWebContentsId = Number(request?.inspectedWebContentsId)
  const window = devToolsWindowsByInspectedContentsId.get(inspectedWebContentsId)
  devToolsWindowsByInspectedContentsId.delete(inspectedWebContentsId)
  if (!window || window.isDestroyed()) return false
  window.close()
  return true
}

export function registerDevToolsHandlers(): void {
  ipcMain.handle(DEVTOOLS_OPEN_WINDOW_CHANNEL, (event, request: DevToolsWindowRequest) => {
    return openDevToolsWindow(BrowserWindow.fromWebContents(event.sender), request)
  })
  ipcMain.handle(DEVTOOLS_CLOSE_WINDOW_CHANNEL, (_event, request: DevToolsWindowRequest) => {
    return closeDevToolsWindow(request)
  })
}
