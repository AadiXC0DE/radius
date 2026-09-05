import { BrowserWindow, ipcMain } from 'electron'
import { showBrowserMessageBox } from '@main/features/dialogs/native-browser-dialog'
import {
  REPOST_FORM_DIALOG_SHOW_CHANNEL,
  type RepostFormDialogRequest,
  type RepostFormDialogResponse,
} from '@shared/navigation/contracts'

export async function showRepostFormDialog(
  parent: BrowserWindow,
  request: RepostFormDialogRequest,
  signal?: AbortSignal,
): Promise<RepostFormDialogResponse> {
  const result = await showBrowserMessageBox(parent, {
    signal,
    message: 'Confirm form resubmission',
    detail: request.url + '\n\nTo display this page, the site needs to resend information you already submitted.',
    buttons: ['Cancel', 'Continue'], cancelId: 0, defaultId: 0, noLink: true,
  })
  return result.response === 1 ? { action: 'repost' } : { action: 'cancel' }
}

export function registerRepostFormDialogHandlers(): void {
  ipcMain.handle(REPOST_FORM_DIALOG_SHOW_CHANNEL, async (event, request: RepostFormDialogRequest): Promise<RepostFormDialogResponse> => {
    const parent = BrowserWindow.fromWebContents(event.sender)
    if (!parent || parent.isDestroyed()) return { action: 'cancel' }
    return showRepostFormDialog(parent, request)
  })
}
