import { writeFile } from 'node:fs/promises'

import {
  BrowserWindow,
  dialog,
  ipcMain,
  type BrowserTab,
  type IpcMainInvokeEvent,
  type WebContents,
} from 'electron'

import {
  PRINT_TAB_CHANNEL,
  PRINT_TAB_TO_PDF_CHANNEL,
  type BrowserShellPrintTabRequest,
  type BrowserShellPrintTabResponse,
  type BrowserShellPrintTabToPdfRequest,
  type BrowserShellPrintTabToPdfResponse,
} from '@shared/print/contracts'

type PrintableBrowserWindow = BrowserWindow & {
  getBrowserTab?: (tabId: number) => BrowserTab | null
}

function getWindow(event: IpcMainInvokeEvent): PrintableBrowserWindow {
  const window = BrowserWindow.fromWebContents(event.sender) as PrintableBrowserWindow | null
  if (!window || window.isDestroyed()) {
    throw new Error('No browser window is available for this request.')
  }
  return window
}

function getTabWebContents(window: PrintableBrowserWindow, tabId: number): WebContents {
  const webContents = window.getBrowserTab?.(tabId)?.webContents
  if (!webContents || webContents.isDestroyed()) {
    throw new Error('No printable WebContents is available for that tab.')
  }
  return webContents
}

export function registerPrintHandlers(): void {
  ipcMain.handle(PRINT_TAB_CHANNEL, async (event, request: BrowserShellPrintTabRequest): Promise<BrowserShellPrintTabResponse> => {
    try {
      const webContents = getTabWebContents(getWindow(event), Number(request.tabId))
      const ok = await new Promise<boolean>((resolve) => {
        webContents.print({
          silent: Boolean(request.silent),
          printBackground: request.printBackground !== false,
        }, (success, failureReason) => {
          if (!success && failureReason) {
            console.warn('[browser-shell:print] print failed', failureReason)
          }
          resolve(success)
        })
      })
      return { ok }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })

  ipcMain.handle(PRINT_TAB_TO_PDF_CHANNEL, async (event, request: BrowserShellPrintTabToPdfRequest): Promise<BrowserShellPrintTabToPdfResponse> => {
    try {
      const sourceWindow = getWindow(event)
      const webContents = getTabWebContents(sourceWindow, Number(request.tabId))
      const result = await dialog.showSaveDialog(sourceWindow, {
        defaultPath: request.defaultPath,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      })
      if (result.canceled || !result.filePath) {
        return { ok: true, canceled: true }
      }
      const data = await webContents.printToPDF({
        printBackground: request.printBackground !== false,
      })
      await writeFile(result.filePath, data)
      return { ok: true, filePath: result.filePath }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  })
}
