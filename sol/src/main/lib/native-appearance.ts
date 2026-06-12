import { nativeTheme } from 'electron'
import type { BrowserWindow } from 'electron'

import { getPrivateBrowsingProfile } from '@main/features/private-browsing/private-browsing'
import { getProfileWindowManager } from '@main/features/profiles/window-manager/profile-window-manager'

export type NativeAppearance = 'light' | 'dark'

export function getNativeAppearance(): NativeAppearance {
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function getNativeAppearanceForWindow(
  window: BrowserWindow | null | undefined,
): NativeAppearance {
  if (!window || window.isDestroyed()) {
    return getNativeAppearance()
  }
  const profileId = getProfileWindowManager().getWindowProfileId(window.id)
  const profile = getPrivateBrowsingProfile(profileId)
  if (profile?.offTheRecord === true) {
    return 'dark'
  }
  return getNativeAppearance()
}
