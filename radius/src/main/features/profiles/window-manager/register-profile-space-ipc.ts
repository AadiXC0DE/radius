import { BrowserWindow, ipcMain } from 'electron'
import type { OpenProfileWindowResult } from '@shared/profiles/contracts'
import { PROFILE_SWITCH_SPACE_CHANNEL } from '@shared/profiles/channels'

/** Only the owning browser shell can switch its logical surface. */
export function registerProfileSpaceIpc(
  switchSpace: (source: BrowserWindow, profileId: string) => Promise<OpenProfileWindowResult>,
): void {
  ipcMain.handle(PROFILE_SWITCH_SPACE_CHANNEL, (event, profileId: unknown) => {
    const source = BrowserWindow.fromWebContents(event.sender)
    if (!source || source.webContents !== event.sender || typeof profileId !== 'string'
      || !profileId || profileId.length > 256) throw new Error('Invalid Space switch request.')
    return switchSpace(source, profileId)
  })
}
