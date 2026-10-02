import { BrowserWindow, ipcMain, type WebContents } from 'electron'

import type {
  BrowserShellProfileRecord,
  BrowserImportRunInput,
  BrowserImportRunResult,
  CreateProfileInput,
  CurrentProfileContext,
  DiscoverBrowserImportsResult,
  ImportBrowserProfileInput,
  ImportChromeProfileInput,
  OpenProfileWindowResult,
  ProfileSwitcherMenuResult,
  ProfileSwitcherMenuShowRequest,
  SetProfileColorInput,
} from '@shared/profiles/contracts'
import type { BrowserShellOpenPrivateWindowResponse } from '@shared/private-browsing/contracts'
import type { SettingsWindowShowOptions } from '@shared/settings/contracts'

import { discoverBrowserImportsInBackground } from '@main/features/profiles/import/browser-import-discovery-background'
import { runBrowserImport } from '@main/features/profiles/import/browser-import-orchestrator'
import {
  consumePendingImportedTabs,
  createProfile,
  importBrowserProfile,
  importChromeProfile,
  prepareProfileBuiltIns,
} from '@main/features/profiles/import/create-or-import-profile'
import { pickBrowserProfileDirectory, pickChromeProfileDirectory } from '@main/features/profiles/import/chrome-profile-picker'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'
import { dispatchNativeProfileMenuResponse } from '@main/features/profiles/profile-menu-command'
import { registerProfileSpaceIpc } from '@main/features/profiles/window-manager/register-profile-space-ipc'
import { getNativeBrowserShellBridge } from '@main/features/native-shell/native-browser-shell-bridge'
import { getNativeBrowserShellIdForWebContents } from '@main/features/native-shell/native-browser-shell'
import { createMacNativeSettingsBridge } from '@main/features/settings/native-settings-bridge'
import { resolveProfileColor } from '@shared/profiles/palette'
import { getPrivateBrowsingProfile } from '@main/features/private-browsing/private-browsing'

import {
  PROFILE_CREATE_CHANNEL,
  PROFILE_CONSUME_IMPORTED_TABS_CHANNEL,
  PROFILE_CURRENT_CHANNEL,
  PROFILE_CURRENT_SYNC_CHANNEL,
  PROFILE_IMPORT_BROWSER_CHANNEL,
  PROFILE_IMPORT_BROWSER_DISCOVER_CHANNEL,
  PROFILE_IMPORT_BROWSER_RUN_CHANNEL,
  PROFILE_IMPORT_CHANNEL,
  PROFILE_LIST_CHANNEL,
  PROFILE_OPEN_WINDOW_CHANNEL,
  PROFILE_PICK_BROWSER_DIRECTORY_CHANNEL,
  PROFILE_PICK_DIRECTORY_CHANNEL,
  PROFILE_SET_COLOR_CHANNEL,
  PROFILE_SHOW_SWITCHER_MENU_CHANNEL,
} from '@shared/profiles/channels'

type RegisterProfileIpcDeps = {
  openProfileWindow: (profileId: string) => OpenProfileWindowResult
  switchSpace: (source: BrowserWindow, profileId: string) => Promise<OpenProfileWindowResult>
  openPrivateWindow: () => BrowserShellOpenPrivateWindowResponse | Promise<BrowserShellOpenPrivateWindowResponse>
  openSettings: (options: SettingsWindowShowOptions) => unknown
  setProfileColor: (profileId: string, color: string) => BrowserShellProfileRecord | null
  decorateProfile?: (profile: BrowserShellProfileRecord | null) => BrowserShellProfileRecord | null
  onProfilesChanged?: () => void
}

export function registerProfileIpc(deps: RegisterProfileIpcDeps): void {
  const currentProfileContext = (sender: WebContents): CurrentProfileContext => {
    const window = BrowserWindow.fromWebContents(sender)
    const profileId = window ? getProfileWindowManager().getWindowProfileId(window.id) : null
    const profile = profileId
      ? getProfileRegistry().getProfile(profileId) ?? getPrivateBrowsingProfile(profileId)
      : null
    return { profile: deps.decorateProfile?.(profile) ?? profile }
  }

  ipcMain.handle(PROFILE_LIST_CHANNEL, (): BrowserShellProfileRecord[] => {
    return getProfileRegistry()
      .listProfiles()
      .map((profile) => deps.decorateProfile?.(profile) ?? profile)
  })

  ipcMain.handle(PROFILE_CURRENT_CHANNEL, (event): CurrentProfileContext => {
    return currentProfileContext(event.sender)
  })

  ipcMain.on(PROFILE_CURRENT_SYNC_CHANNEL, (event) => {
    event.returnValue = currentProfileContext(event.sender)
  })

  ipcMain.handle(PROFILE_CREATE_CHANNEL, async (_event, input?: CreateProfileInput): Promise<BrowserShellProfileRecord> => {
    const profile = createProfile(input ?? {})
    await prepareProfileBuiltIns(profile)
    deps.onProfilesChanged?.()
    return profile
  })

  ipcMain.handle(PROFILE_IMPORT_BROWSER_DISCOVER_CHANNEL, (): Promise<DiscoverBrowserImportsResult> => {
    return discoverBrowserImportsInBackground()
  })

  ipcMain.handle(PROFILE_IMPORT_BROWSER_CHANNEL, async (_event, input: ImportBrowserProfileInput): Promise<BrowserShellProfileRecord> => {
    const profile = importBrowserProfile(input)
    await prepareProfileBuiltIns(profile)
    deps.onProfilesChanged?.()
    return profile
  })

  ipcMain.handle(PROFILE_IMPORT_BROWSER_RUN_CHANNEL, async (_event, input: BrowserImportRunInput): Promise<BrowserImportRunResult> => {
    const result = await runBrowserImport(input)
    deps.onProfilesChanged?.()
    return result
  })

  ipcMain.handle(PROFILE_IMPORT_CHANNEL, async (_event, input: ImportChromeProfileInput): Promise<BrowserShellProfileRecord> => {
    const profile = importChromeProfile(input)
    await prepareProfileBuiltIns(profile)
    deps.onProfilesChanged?.()
    return profile
  })

  ipcMain.handle(PROFILE_OPEN_WINDOW_CHANNEL, (_event, profileId: string): OpenProfileWindowResult => {
    return deps.openProfileWindow(profileId)
  })

  registerProfileSpaceIpc(deps.switchSpace)

  ipcMain.handle(PROFILE_PICK_DIRECTORY_CHANNEL, (event): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return pickChromeProfileDirectory(window)
  })

  ipcMain.handle(PROFILE_PICK_BROWSER_DIRECTORY_CHANNEL, (event): Promise<string | null> => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return pickBrowserProfileDirectory(window)
  })

  ipcMain.handle(PROFILE_CONSUME_IMPORTED_TABS_CHANNEL, (_event, profileId: string): void => {
    consumePendingImportedTabs(profileId)
    deps.onProfilesChanged?.()
  })

  ipcMain.handle(PROFILE_SET_COLOR_CHANNEL, (_event, input: SetProfileColorInput): BrowserShellProfileRecord | null => {
    if (!input || typeof input.profileId !== 'string' || typeof input.color !== 'string') {
      return null
    }
    const profile = deps.setProfileColor(input.profileId, input.color)
    if (profile) {
      deps.onProfilesChanged?.()
    }
    return profile
  })

  ipcMain.handle(
    PROFILE_SHOW_SWITCHER_MENU_CHANNEL,
    async (event, payload: ProfileSwitcherMenuShowRequest): Promise<ProfileSwitcherMenuResult> => {
      if (process.platform !== 'darwin') return null

      const window = BrowserWindow.fromWebContents(event.sender)
      const activeProfileId = window
        ? getProfileWindowManager().getWindowProfileId(window.id)
        : null

      const profiles = getProfileRegistry().listProfiles().map((profile) => ({
        id: profile.id,
        name: profile.name,
        isActive: profile.id === activeProfileId,
        colorHex: resolveProfileColor(profile).hex,
      }))

      if (
        payload?.presentationTarget === 'native-shell-profile-control'
        && process.env.RADIUS_SWIFT_PROFILE_MENU !== '0'
      ) {
        const shellId = getNativeBrowserShellIdForWebContents(event.sender)
        const nativeShellBridge = getNativeBrowserShellBridge()
        if (window && shellId && nativeShellBridge.isProfileMenuAvailable()) {
          const result = nativeShellBridge.showProfileMenu(shellId, { profiles })
          if (result) {
            await dispatchNativeProfileMenuResponse(result, activeProfileId, {
              ...deps,
              openProfileWindow: id => activeProfileId && getPrivateBrowsingProfile(activeProfileId)
                ? deps.openProfileWindow(id) : deps.switchSpace(window, id),
              createSpace: async () => {
                // Reuse the exact Settings naming/confirmation sheet. No
                // Profile is persisted until the user confirms that sheet.
                deps.openSettings({ section: 'profiles', profileId: activeProfileId ?? undefined,
                  sourceWindowId: window.id, createProfile: true })
              },
            })
            return null
          }
        }
      }

      const bridge = createMacNativeSettingsBridge()
      if (!bridge.isAvailable()) return null

      const result = bridge.showProfileMenu({
        profiles,
        screenX: typeof payload?.screenX === 'number' ? payload.screenX : 0,
        screenY: typeof payload?.screenY === 'number' ? payload.screenY : 0,
      })

      if (result.action === 'select-profile' && result.profileId) {
        return { action: 'select-profile' as const, profileId: result.profileId }
      }
      if (result.action === 'open-private-window') {
        return { action: 'open-private-window' as const }
      }
      if (result.action === 'edit-profiles') {
        return { action: 'edit-profiles' as const }
      }
      return null
    },
  )
}
