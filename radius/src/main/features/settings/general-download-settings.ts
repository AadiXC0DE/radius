import { app, session, type Session } from 'electron'
import { accessSync, constants, statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { getProfileRegistry } from '@main/features/profiles/registry/profile-registry'
import { getNativeSettingsPreferenceOverrides, updateNativeSettingsPreferences } from './settings-preferences-store'

export function generalDownloadSession(profileId?: string): Session {
  const registry = getProfileRegistry()
  const id = profileId ?? registry.getDefaultProfileId()
  const profile = id ? registry.getProfile(id) : null
  return profile ? session.fromPartition(profile.partition) : session.defaultSession
}
export function defaultDownloadDirectory(profileId?: string): string {
  return generalDownloadSession(profileId).getDownloadPrefs().defaultDirectory || app.getPath('downloads')
}
export function applyGeneralDownloadSettings(ses: Session): void {
  const saved = getNativeSettingsPreferenceOverrides()
  const patch: Electron.DownloadPrefsPatch = {}
  if (saved.defaultDownloadDirectory) patch.defaultDirectory = saved.defaultDownloadDirectory
  if (typeof saved.askWhereToSaveDownloads === 'boolean') patch.promptForDownload = saved.askWhereToSaveDownloads
  if (Object.keys(patch).length && !ses.setDownloadPrefs(patch)) throw new Error('Chromium could not apply the download preferences.')
}
export function setGeneralDownloadSettings(patch: Electron.DownloadPrefsPatch): void {
  if (patch.defaultDirectory !== undefined) {
    const directory = patch.defaultDirectory
    if (!isAbsolute(directory) || !statSync(directory).isDirectory()) throw new Error('Choose a download folder.')
    accessSync(directory, constants.W_OK)
  }
  const targets = [...new Set(getProfileRegistry().listProfiles().map(profile => session.fromPartition(profile.partition)))]
  const before = targets.map(ses => ({ ses, prefs: ses.getDownloadPrefs() }))
  try {
    for (const { ses } of before) if (!ses.setDownloadPrefs(patch)) throw new Error('A Profile could not update its download preferences. Check managed browser policies.')
    updateNativeSettingsPreferences({
      ...(patch.defaultDirectory !== undefined ? { defaultDownloadDirectory: patch.defaultDirectory } : {}),
      ...(patch.promptForDownload !== undefined ? { askWhereToSaveDownloads: patch.promptForDownload } : {}),
    })
  } catch (error) {
    for (const { ses, prefs } of before) ses.setDownloadPrefs({ defaultDirectory: prefs.defaultDirectory, promptForDownload: prefs.promptForDownload })
    throw error
  }
}
