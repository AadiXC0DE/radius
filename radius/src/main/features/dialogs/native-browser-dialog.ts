import { randomUUID } from 'node:crypto'
import { dialog, nativeTheme, type BrowserWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron'
import {
  getNativeWorktreeDeleteDialogBridge,
  type NativeBrowserDialogPayload,
  type NativeBrowserDialogResult,
} from '@main/features/worktrees/native-worktree-delete-dialog-bridge'

// Presentation only: no grants, installs, credentials storage or navigation.
export async function showNativeBrowserDialog(
  parent: BrowserWindow,
  payload: NativeBrowserDialogPayload,
  signal?: AbortSignal,
): Promise<NativeBrowserDialogResult> {
  if (signal?.aborted || parent.isDestroyed()) return { decision: 'cancel' }
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (!bridge.isBrowserDialogAvailable()) return { decision: 'show-failed' }
  const id = `browser-dialog:${randomUUID()}`
  let cancel: () => void = () => {}
  const cancelled = new Promise<NativeBrowserDialogResult>((resolve) => {
    cancel = () => { bridge.hideWorktreeDeleteDialog(id); resolve({ decision: 'cancel' }) }
  })
  signal?.addEventListener('abort', cancel, { once: true })
  parent.once('closed', cancel)
  parent.webContents.once('render-process-gone', cancel)
  try {
    return await Promise.race([
      bridge.showBrowserDialog(id, parent.getNativeWindowHandle(), {
        appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        acceptsReturnKey: true, trapsFocus: true, dismissesOnOutsideClick: false,
        ...payload,
      }),
      cancelled,
    ])
  } finally {
    signal?.removeEventListener('abort', cancel)
    parent.removeListener('closed', cancel)
    parent.webContents.removeListener('render-process-gone', cancel)
  }
}

// Preserve the caller's button indexes and safe default/cancel choices while
// replacing the OS alert chrome with the same card as page dialogs on macOS.
export async function showBrowserMessageBox(
  parent: BrowserWindow | null,
  options: MessageBoxOptions,
): Promise<MessageBoxReturnValue> {
  const buttons = options.buttons?.length ? options.buttons : ['OK']
  const cancelId = options.cancelId ?? 0
  const primaryId = buttons.findIndex((_, index) => index !== cancelId)
  const primary = primaryId < 0 ? cancelId : primaryId
  const secondary = buttons.findIndex((_, index) => index !== primary && index !== cancelId)
  const defaultId = options.defaultId ?? 0
  if (options.signal?.aborted || parent?.isDestroyed()) return { response: cancelId, checkboxChecked: false }
  if (parent && buttons.length <= 3) {
    const result = await showNativeBrowserDialog(parent, {
      title: options.message || options.title || '', detail: options.detail || '',
      primaryLabel: buttons[primary],
      ...(buttons.length > 1 ? { cancelLabel: buttons[cancelId] } : {}),
      ...(secondary >= 0 ? { secondaryLabel: buttons[secondary] } : {}),
      defaultAction: defaultId === primary ? 'primary' : defaultId === secondary ? 'secondary' : 'cancel',
      checkboxLabel: options.checkboxLabel, checkboxChecked: options.checkboxChecked,
    }, options.signal)
    if (result.decision !== 'show-failed') return {
      response: result.decision === 'accept' ? primary : result.decision === 'secondary' ? secondary : cancelId,
      checkboxChecked: result.checkboxChecked === true,
    }
  }
  return parent ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options)
}
