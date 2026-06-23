import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'

export type BrowserImportLaunchMode = 'nux' | 'in-app'

export type BrowserImportLaunchResult = {
  importedProfileId: string
}

export type BrowserImportOpenedWindow = {
  windowId: number
}

export type BrowserImportLaunchDeps = {
  runBrowserImportWizard: () => Promise<BrowserShellProfileRecord[]>
  setDefaultProfile: (profileId: string) => void
  openProfileWindow: (profileId: string) => BrowserImportOpenedWindow | void
  closeSourceWindow?: (options: { importedProfileId: string; importedWindowId: number | null }) => void
  refreshApplicationMenu: () => void
  refreshSettingsWindow: (options: { profileId: string; section: 'profiles' }) => void
}

export async function runBrowserImportLaunch(
  options: { mode: BrowserImportLaunchMode },
  deps: BrowserImportLaunchDeps,
): Promise<BrowserImportLaunchResult | null> {
  const shouldSetDefaultProfile = options.mode === 'nux'
  const shouldOpenProfileWindow = options.mode === 'in-app'
  const profiles = await deps.runBrowserImportWizard()
  const preferredProfile = profiles[0]
  if (!preferredProfile) {
    return null
  }

  if (shouldSetDefaultProfile) {
    deps.setDefaultProfile(preferredProfile.id)
  }
  const openResult = shouldOpenProfileWindow
    ? deps.openProfileWindow(preferredProfile.id)
    : undefined
  const importedWindowId = openResult && typeof openResult.windowId === 'number'
    ? openResult.windowId
    : null
  if (options.mode === 'in-app') {
    deps.closeSourceWindow?.({
      importedProfileId: preferredProfile.id,
      importedWindowId,
    })
  }
  deps.refreshApplicationMenu()
  deps.refreshSettingsWindow({ profileId: preferredProfile.id, section: 'profiles' })

  return {
    importedProfileId: preferredProfile.id,
  }
}
