import { BrowserWindow, ipcMain, type WebContents } from 'electron'

import { getNativeBrowserShellBridge } from './native-browser-shell-bridge'
import {
  NATIVE_BROWSER_SHELL_HIDE_CHANNEL,
  NATIVE_BROWSER_SHELL_FOCUS_ADDRESS_CHANNEL,
  NATIVE_BROWSER_SHELL_INTENT_EVENT,
  NATIVE_BROWSER_SHELL_SHOW_CHANNEL,
  NATIVE_BROWSER_SHELL_UPDATE_CHANNEL,
  type NativeBrowserShellState,
} from '@shared/native-shell/contracts'
import { sanitizeNativeBrowserShellState } from '@shared/native-shell/sanitize'

type NativeBrowserShellOwner = {
  sender: WebContents
  onDestroyed: () => void
}

export function registerNativeBrowserShellHandlers(): void {
  const bridge = getNativeBrowserShellBridge()
  const owners = new Map<string, NativeBrowserShellOwner>()

  const releaseOwner = (shellId: string, hide: boolean): boolean => {
    const owner = owners.get(shellId)
    if (owner) {
      owner.sender.removeListener('destroyed', owner.onDestroyed)
      owners.delete(shellId)
    }
    return hide ? bridge.hide(shellId) : owner !== undefined
  }

  ipcMain.handle(
    NATIVE_BROWSER_SHELL_SHOW_CHANNEL,
    (event, rawState: NativeBrowserShellState): boolean => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed() || !bridge.isAvailable()) return false
      const state = sanitizeNativeBrowserShellState(rawState)
      if (!state.shellId) return false
      const sender = event.sender
      const existingOwner = owners.get(state.shellId)
      if (existingOwner && existingOwner.sender.id !== sender.id) return false
      if (existingOwner) {
        existingOwner.sender.removeListener('destroyed', existingOwner.onDestroyed)
        owners.delete(state.shellId)
      }
      const shown = bridge.show(
        state.shellId,
        sourceWindow.getNativeWindowHandle(),
        state,
        (intent) => {
          if (owners.get(state.shellId)?.sender === sender && !sender.isDestroyed()) {
            sender.send(NATIVE_BROWSER_SHELL_INTENT_EVENT, intent)
          }
        },
      )
      if (!shown) return false

      const onDestroyed = () => {
        if (owners.get(state.shellId)?.sender !== sender) return
        owners.delete(state.shellId)
        bridge.hide(state.shellId)
      }
      owners.set(state.shellId, { sender, onDestroyed })
      sender.once('destroyed', onDestroyed)
      return true
    },
  )

  ipcMain.handle(
    NATIVE_BROWSER_SHELL_UPDATE_CHANNEL,
    (event, rawState: NativeBrowserShellState): boolean => {
      const state = sanitizeNativeBrowserShellState(rawState)
      return (
        Boolean(state.shellId) &&
        owners.get(state.shellId)?.sender === event.sender &&
        bridge.update(state.shellId, state)
      )
    },
  )

  ipcMain.handle(NATIVE_BROWSER_SHELL_HIDE_CHANNEL, (event, rawShellId: string): boolean => {
    const shellId = String(rawShellId ?? '').slice(0, 256)
    if (!shellId || owners.get(shellId)?.sender !== event.sender) return false
    return releaseOwner(shellId, true)
  })

  ipcMain.handle(
    NATIVE_BROWSER_SHELL_FOCUS_ADDRESS_CHANNEL,
    (event, rawShellId: string): boolean => {
      const shellId = String(rawShellId ?? '').slice(0, 256)
      if (!shellId || owners.get(shellId)?.sender !== event.sender) return false
      return bridge.focusAddress(shellId)
    },
  )
}
