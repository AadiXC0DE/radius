import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

// If you are implementing first-run/NUX browser import, call this flow with
// mode: 'nux' so the imported profile replaces the pristine synthetic default.
export type BrowserImportLaunchMode = 'nux' | 'in-app'

export type BrowserImportLaunchResult = {
  importedProfileId: string
  replacedPristineDefault: boolean
}

export type BrowserImportOpenedWindow = {
  windowId: number
}

export type BrowserImportLaunchDeps = {
  runBrowserImportWizard: () => Promise<BrowserShellProfileRecord[]>
  getPristineSyntheticDefaultProfileId: () => string | null
  setDefaultProfile: (profileId: string) => void
  openProfileWindow: (profileId: string) => BrowserImportOpenedWindow | void
  closeSourceWindow?: (options: { importedProfileId: string; importedWindowId: number | null }) => void
  removePristineSyntheticDefaultProfile: (profileId: string | null, preferredProfileId: string) => void
  refreshApplicationMenu: () => void
  refreshSettingsWindow: (options: { profileId: string; section: 'profiles' }) => void
}

export async function runBrowserImportLaunch(
  options: { mode: BrowserImportLaunchMode },
  deps: BrowserImportLaunchDeps,
): Promise<BrowserImportLaunchResult | null> {
  const shouldReplacePristineDefault = options.mode === 'nux'
  const placeholderProfileId = shouldReplacePristineDefault
    ? deps.getPristineSyntheticDefaultProfileId()
    : null
  const profiles = await deps.runBrowserImportWizard()
  const preferredProfile = profiles[0]
  if (!preferredProfile) {
    return null
  }

  if (shouldReplacePristineDefault) {
    deps.setDefaultProfile(preferredProfile.id)
  }
  const openResult = deps.openProfileWindow(preferredProfile.id)
  const importedWindowId = openResult && typeof openResult.windowId === 'number'
    ? openResult.windowId
    : null
  if (shouldReplacePristineDefault) {
    deps.removePristineSyntheticDefaultProfile(placeholderProfileId, preferredProfile.id)
  } else {
    deps.closeSourceWindow?.({
      importedProfileId: preferredProfile.id,
      importedWindowId,
    })
  }
  deps.refreshApplicationMenu()
  deps.refreshSettingsWindow({ profileId: preferredProfile.id, section: 'profiles' })

  return {
    importedProfileId: preferredProfile.id,
    replacedPristineDefault: shouldReplacePristineDefault,
  }
}
