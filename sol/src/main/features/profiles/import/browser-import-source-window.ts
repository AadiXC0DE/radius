export type BrowserImportSourceWindow = {
  id: number
  isDestroyed: () => boolean
  close: () => void
}

export type CloseBrowserImportSourceWindowOptions = {
  sourceWindow: BrowserImportSourceWindow | null
  importedWindowId: number | null
  getWindowProfileId: (windowId: number) => string | null
}

export function closeBrowserImportSourceWindow({
  sourceWindow,
  importedWindowId,
  getWindowProfileId,
}: CloseBrowserImportSourceWindowOptions): boolean {
  if (!sourceWindow || sourceWindow.isDestroyed()) return false
  if (importedWindowId !== null && sourceWindow.id === importedWindowId) return false
  if (getWindowProfileId(sourceWindow.id) === null) return false

  sourceWindow.close()
  return true
}
