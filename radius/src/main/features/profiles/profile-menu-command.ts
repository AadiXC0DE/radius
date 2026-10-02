import type { NativeBrowserShellProfileMenuResponse } from '@main/features/native-shell/native-browser-shell-bridge'
import type { BrowserShellOpenPrivateWindowResponse } from '@shared/private-browsing/contracts'
import type { OpenProfileWindowResult } from '@shared/profiles/contracts'
import type { SettingsWindowShowOptions } from '@shared/settings/contracts'

export type NativeProfileMenuCommands = {
  openProfileWindow: (profileId: string) => OpenProfileWindowResult | Promise<OpenProfileWindowResult>
  openPrivateWindow: () => BrowserShellOpenPrivateWindowResponse | Promise<BrowserShellOpenPrivateWindowResponse>
  openSettings: (options: SettingsWindowShowOptions) => unknown
  createSpace?: () => Promise<void>
}

/** Executes a Swift profile-menu result against the main-process authorities. */
export async function dispatchNativeProfileMenuResponse(
  response: NativeBrowserShellProfileMenuResponse,
  currentProfileId: string | null,
  commands: NativeProfileMenuCommands,
): Promise<void> {
  if (response.action === 'create-space') {
    if (!commands.createSpace) throw new Error('Space creation is unavailable.')
    await commands.createSpace()
    return
  }
  if (response.action === 'select-profile') {
    await commands.openProfileWindow(response.profileId)
    return
  }
  if (response.action === 'open-private-window') {
    await commands.openPrivateWindow()
    return
  }
  if (response.action === 'edit-profiles') {
    commands.openSettings({
      section: 'profiles',
      profileId: currentProfileId ?? undefined,
    })
  }
}
