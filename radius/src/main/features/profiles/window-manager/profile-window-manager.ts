import { createRequire } from 'node:module'
import type { BrowserWindow as ElectronBrowserWindow } from 'electron'

import { windowActivationSuppressed } from '@main/windows/agent-window-mode'
import { activeProfileSpaceWindow, profileSpaceHost } from './profile-space-presentation'

const requireFromHere = createRequire(import.meta.url)

type BrowserWindowModule = {
  fromId: (id: number) => ElectronBrowserWindow | null
}

let browserWindowModule: BrowserWindowModule | null = null

function getBrowserWindowModule(): BrowserWindowModule {
  if (!browserWindowModule) {
    const BrowserWindow = (requireFromHere('electron') as typeof import('electron')).BrowserWindow
    if (!BrowserWindow) throw new Error('Electron BrowserWindow module is unavailable')
    browserWindowModule = BrowserWindow
  }
  const module = browserWindowModule
  if (!module) throw new Error('Electron BrowserWindow module is unavailable')
  return module
}

export type ProfileWindowManager = {
  registerWindow: (profileId: string, window: ElectronBrowserWindow) => void
  unregisterWindow: (windowId: number) => void
  getWindowProfileId: (windowId: number) => string | null
  getFocusedWindowProfileId: () => string | null
  getWindowForProfile: (profileId: string) => ElectronBrowserWindow | null
  /**
   * Enumerate every live (non-destroyed) BrowserWindow registered to the
   * given profile. Used by cross-window tear-out hit-testing to find every
   * eligible drop target. Returns an empty array if the profile has no
   * registered windows.
   */
  getWindowsForProfile: (profileId: string) => ElectronBrowserWindow[]
  focusOrCreateProfileWindow: (
    profileId: string,
    createWindow: (profileId: string) => ElectronBrowserWindow,
  ) => { window: ElectronBrowserWindow; created: boolean }
}

export function createProfileWindowManager(
  browserWindow: BrowserWindowModule = getBrowserWindowModule(),
): ProfileWindowManager {
  const windowIdToProfileId = new Map<number, string>()
  // Tracks the most-recently-registered window per profile. Drives single-
  // window features like `focusOrCreateProfileWindow` that intentionally
  // operate on one canonical window per profile.
  const profileIdToWindow = new Map<string, ElectronBrowserWindow>()
  // Reverse index of every live window per profile. Required for cross-
  // window tab tear-out hit-testing, which must consider every same-profile
  // window as a potential drop target — not just the most-recent one.
  const profileIdToWindowIds = new Map<string, Set<number>>()

  function pruneDestroyedForProfile(profileId: string): void {
    const ids = profileIdToWindowIds.get(profileId)
    if (!ids) return
    for (const id of Array.from(ids)) {
      const window = browserWindow.fromId(id)
      if (!window || window.isDestroyed()) {
        ids.delete(id)
        windowIdToProfileId.delete(id)
      }
    }
    if (ids.size === 0) {
      profileIdToWindowIds.delete(profileId)
    }
  }

  return {
    registerWindow(profileId, window) {
      windowIdToProfileId.set(window.id, profileId)
      profileIdToWindow.set(profileId, window)
      let ids = profileIdToWindowIds.get(profileId)
      if (!ids) {
        ids = new Set<number>()
        profileIdToWindowIds.set(profileId, ids)
      }
      ids.add(window.id)
    },
    unregisterWindow(windowId) {
      const profileId = windowIdToProfileId.get(windowId)
      if (!profileId) {
        return
      }
      windowIdToProfileId.delete(windowId)
      const window = profileIdToWindow.get(profileId)
      if (window?.id === windowId) {
        profileIdToWindow.delete(profileId)
      }
      const ids = profileIdToWindowIds.get(profileId)
      if (ids) {
        ids.delete(windowId)
        if (ids.size === 0) {
          profileIdToWindowIds.delete(profileId)
        } else if (!profileIdToWindow.has(profileId)) {
          // Re-elect a canonical window for the profile so single-window
          // helpers keep working when the previous canonical window is
          // unregistered out from under us.
          for (const id of ids) {
            const candidate = browserWindow.fromId(id)
            if (candidate && !candidate.isDestroyed()) {
              profileIdToWindow.set(profileId, candidate)
              break
            }
          }
        }
      }
    },
    getWindowProfileId(windowId) {
      return windowIdToProfileId.get(windowId) ?? null
    },
    getFocusedWindowProfileId() {
      for (const [profileId, ids] of profileIdToWindowIds.entries()) {
        for (const id of ids) {
          const window = browserWindow.fromId(id)
          if (window && !window.isDestroyed() && window.isFocused()) {
            return windowIdToProfileId.get(activeProfileSpaceWindow(window).id) ?? profileId
          }
        }
      }
      return null
    },
    getWindowForProfile(profileId) {
      const window = profileIdToWindow.get(profileId) ?? null
      if (!window || window.isDestroyed()) {
        profileIdToWindow.delete(profileId)
        pruneDestroyedForProfile(profileId)
        return null
      }
      return window
    },
    getWindowsForProfile(profileId) {
      pruneDestroyedForProfile(profileId)
      const ids = profileIdToWindowIds.get(profileId)
      if (!ids) return []
      const windows: ElectronBrowserWindow[] = []
      for (const id of ids) {
        const window = browserWindow.fromId(id)
        if (window && !window.isDestroyed()) {
          windows.push(window)
        }
      }
      return windows
    },
    focusOrCreateProfileWindow(profileId, createWindow) {
      const existing = this.getWindowForProfile(profileId)
      // Explicit "open window" must not expose a retained background runtime
      // whose content is leased to another visible surface.
      if (existing && (profileSpaceHost(existing) !== existing
        || activeProfileSpaceWindow(existing) !== existing)) {
        return { window: createWindow(profileId), created: true }
      }
      if (existing) {
        if (existing.isMinimized()) {
          existing.restore()
        }
        if (windowActivationSuppressed()) {
          existing.showInactive()
        } else {
          existing.show()
          existing.focus()
        }
        return { window: existing, created: false }
      }

      const window = createWindow(profileId)
      return { window, created: true }
    },
  }
}

let profileWindowManagerSingleton: ProfileWindowManager | null = null

export function getProfileWindowManager(): ProfileWindowManager {
  if (!profileWindowManagerSingleton) {
    profileWindowManagerSingleton = createProfileWindowManager()
  }
  return profileWindowManagerSingleton
}
