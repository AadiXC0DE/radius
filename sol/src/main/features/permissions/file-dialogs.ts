import { BrowserWindow, dialog, ipcMain } from 'electron'

import {
  FILE_DIALOG_SHOW_CHANNEL,
  type BrowserShellFileDialogRequest,
  type BrowserShellFileDialogResponse,
} from '@shared/files/contracts'

function displayOrigin(origin: string | undefined): string {
  if (!origin) return 'this site'
  try {
    return new URL(origin).host || origin
  } catch {
    return origin
  }
}

function fileFilters(accept: readonly string[] | undefined): Electron.FileFilter[] | undefined {
  if (!accept?.length) return undefined
  const extensions = accept
    .filter((entry) => entry.startsWith('.') && entry.length > 1)
    .map((entry) => entry.slice(1))
  return extensions.length ? [{ name: 'Allowed files', extensions }] : undefined
}

export function registerFileDialogHandlers(): void {
  ipcMain.handle(
    FILE_DIALOG_SHOW_CHANNEL,
    async (
      event,
      request: BrowserShellFileDialogRequest,
    ): Promise<BrowserShellFileDialogResponse> => {
      const sourceWindow = BrowserWindow.fromWebContents(event.sender)
      if (!sourceWindow || sourceWindow.isDestroyed()) return { action: 'cancel' }

      if (request.kind === 'fsa-write-permission') {
        const result = await dialog.showMessageBox(sourceWindow, {
          type: 'question',
          title: 'Allow file changes?',
          message: 'Allow file changes?',
          detail: `${displayOrigin(request.origin)} wants to modify ${request.handlePath || 'a file'}.`,
          buttons: ['Allow', 'Deny'],
          cancelId: 1,
          defaultId: 0,
          noLink: true,
        })
        return {
          action: 'decision',
          decision: result.response === 0 ? 'grant' : 'deny',
        }
      }

      if (request.kind === 'save') {
        const result = await dialog.showSaveDialog(sourceWindow, {
          title: request.title || 'Save file',
          defaultPath: request.suggestedName || request.defaultFileName,
        })
        return result.canceled || !result.filePath
          ? { action: 'cancel' }
          : { action: 'select-path', path: result.filePath }
      }

      const properties: Electron.OpenDialogOptions['properties'] =
        request.kind === 'directory' || request.mode === 'upload-folder' || request.mode === 'open-directory'
          ? ['openDirectory']
          : request.multiple || request.mode === 'open-multiple'
            ? ['openFile', 'multiSelections']
            : ['openFile']

      const result = await dialog.showOpenDialog(sourceWindow, {
        title: request.title || (request.kind === 'directory' ? 'Choose folder' : 'Choose file'),
        defaultPath: request.startIn || request.defaultFileName,
        properties,
        filters: request.kind === 'open' ? fileFilters(request.accept) : undefined,
      })

      if (result.canceled || result.filePaths.length === 0) return { action: 'cancel' }
      if (request.kind === 'directory') {
        return { action: 'select-path', path: result.filePaths[0] }
      }
      return { action: 'select-paths', paths: result.filePaths }
    },
  )
}
