import { ipcRenderer } from 'electron'

import type { BrowserShellProfilesApi } from '@shared/profiles/contracts'
import { SPACES_LIST_CHANNEL, SPACE_CREATE_CHANNEL, SPACE_SWITCH_CHANNEL } from '@shared/profiles/spaces'

import {
  SPACE_THEME_UPDATED_EVENT,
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
  PROFILE_SWITCH_SPACE_CHANNEL,
  PROFILE_PICK_BROWSER_DIRECTORY_CHANNEL,
  PROFILE_PICK_DIRECTORY_CHANNEL,
  PROFILE_SET_COLOR_CHANNEL,
  PROFILE_SHOW_SWITCHER_MENU_CHANNEL,
  PROFILES_UPDATED_EVENT,
} from '@shared/profiles/channels'

export const profilesApi: BrowserShellProfilesApi = {
  onSpaceThemeUpdated(callback) {
    const handler = (_event: Electron.IpcRendererEvent, colorHex: unknown) => {
      if (typeof colorHex === 'string' && /^#[0-9a-f]{6}$/i.test(colorHex)) callback(colorHex)
    }
    ipcRenderer.on(SPACE_THEME_UPDATED_EVENT, handler)
    return () => ipcRenderer.removeListener(SPACE_THEME_UPDATED_EVENT, handler)
  },
  listSpaces: () => ipcRenderer.invoke(SPACES_LIST_CHANNEL),
  createSpace: (input, draftId) => ipcRenderer.invoke(SPACE_CREATE_CHANNEL, input, draftId),
  switchSpace: spaceId => ipcRenderer.invoke(SPACE_SWITCH_CHANNEL, spaceId),
  listProfiles() {
    return ipcRenderer.invoke(PROFILE_LIST_CHANNEL)
  },
  getCurrentProfile() {
    return ipcRenderer.invoke(PROFILE_CURRENT_CHANNEL)
  },
  getCurrentProfileSync() {
    return ipcRenderer.sendSync(PROFILE_CURRENT_SYNC_CHANNEL)
  },
  createProfile(input) {
    return ipcRenderer.invoke(PROFILE_CREATE_CHANNEL, input)
  },
  discoverBrowserImports() {
    return ipcRenderer.invoke(PROFILE_IMPORT_BROWSER_DISCOVER_CHANNEL)
  },
  importBrowserProfile(input) {
    return ipcRenderer.invoke(PROFILE_IMPORT_BROWSER_CHANNEL, input)
  },
  runBrowserImport(input) {
    return ipcRenderer.invoke(PROFILE_IMPORT_BROWSER_RUN_CHANNEL, input)
  },
  importChromeProfile(input) {
    return ipcRenderer.invoke(PROFILE_IMPORT_CHANNEL, input)
  },
  openProfileWindow(profileId) {
    return ipcRenderer.invoke(PROFILE_OPEN_WINDOW_CHANNEL, profileId)
  },
  switchProfile(profileId) {
    return ipcRenderer.invoke(PROFILE_SWITCH_SPACE_CHANNEL, profileId)
  },
  pickChromeProfileDirectory() {
    return ipcRenderer.invoke(PROFILE_PICK_DIRECTORY_CHANNEL)
  },
  pickBrowserProfileDirectory() {
    return ipcRenderer.invoke(PROFILE_PICK_BROWSER_DIRECTORY_CHANNEL)
  },
  consumePendingImportedTabs(profileId) {
    return ipcRenderer.invoke(PROFILE_CONSUME_IMPORTED_TABS_CHANNEL, profileId)
  },
  setProfileColor(input) {
    return ipcRenderer.invoke(PROFILE_SET_COLOR_CHANNEL, input)
  },
  showProfileSwitcherMenu(request) {
    return ipcRenderer.invoke(PROFILE_SHOW_SWITCHER_MENU_CHANNEL, request)
  },
  onProfilesUpdated(callback) {
    const handler = () => {
      callback()
    }
    ipcRenderer.on(PROFILES_UPDATED_EVENT, handler)
    return () => {
      ipcRenderer.removeListener(PROFILES_UPDATED_EVENT, handler)
    }
  },
}
