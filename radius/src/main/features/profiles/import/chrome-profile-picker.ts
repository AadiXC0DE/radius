import type { BrowserWindow} from 'electron';
import { dialog } from 'electron'

export async function pickBrowserProfileDirectory(window?: BrowserWindow | null): Promise<string | null> {
  const result = window
    ? await dialog.showOpenDialog(window, {
        title: 'Choose Browser Profile Folder',
        buttonLabel: 'Select Profile',
        properties: ['openDirectory'],
      })
    : await dialog.showOpenDialog({
        title: 'Choose Browser Profile Folder',
        buttonLabel: 'Select Profile',
        properties: ['openDirectory'],
      })

  return result.canceled ? null : result.filePaths[0] ?? null
}

export async function pickChromeProfileDirectory(window?: BrowserWindow | null): Promise<string | null> {
  return pickBrowserProfileDirectory(window)
}
