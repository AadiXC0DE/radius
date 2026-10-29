import { randomUUID } from 'node:crypto'
import { dialog, nativeTheme, type BrowserWindow, type MessageBoxOptions, type MessageBoxReturnValue } from 'electron'
import { activeProfileSpaceWindow, onProfileSpaceDeactivated, profileSpaceHost } from '@main/features/profiles/window-manager/profile-space-presentation'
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
  const isCurrent = () => !signal?.aborted && !parent.isDestroyed()
    && activeProfileSpaceWindow(parent) === parent
  if (!isCurrent()) return { decision: 'cancel' }
  const presentationParent = profileSpaceHost(parent)
  if (presentationParent.isDestroyed()) return { decision: 'cancel' }
  // Keep lifecycle tied to the requesting renderer, not the host's hidden
  // profile. Capture it before teardown makes BrowserWindow.webContents throw.
  const contents = parent.webContents
  const bridge = getNativeWorktreeDeleteDialogBridge()
  if (!bridge.isBrowserDialogAvailable()) return { decision: 'show-failed' }
  const id = `browser-dialog:${randomUUID()}`
  let invalidated = false
  let cancel: () => void = () => {}
  const cancelled = new Promise<NativeBrowserDialogResult>((resolve) => {
    cancel = () => {
      if (invalidated) return
      invalidated = true
      try { bridge.hideWorktreeDeleteDialog(id) }
      catch (error) { console.warn('[browser-dialog] Could not dismiss invalidated prompt', error) }
      finally { resolve({ decision: 'cancel' }) }
    }
  })
  const stopTracking = onProfileSpaceDeactivated(parent, cancel)
  signal?.addEventListener('abort', cancel, { once: true })
  parent.once('closed', cancel)
  if (presentationParent !== parent) presentationParent.once('closed', cancel)
  contents.once('render-process-gone', cancel)
  try {
    const result = await Promise.race([
      bridge.showBrowserDialog(id, presentationParent.getNativeWindowHandle(), {
        appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
        acceptsReturnKey: true, trapsFocus: true, dismissesOnOutsideClick: false,
        ...payload,
      }),
      cancelled,
    ])
    return !invalidated && isCurrent() && !presentationParent.isDestroyed() ? result : { decision: 'cancel' }
  } finally {
    stopTracking()
    signal?.removeEventListener('abort', cancel)
    parent.removeListener('closed', cancel)
    if (presentationParent !== parent) presentationParent.removeListener('closed', cancel)
    contents.removeListener('render-process-gone', cancel)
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
  const isCurrent = () => !options.signal?.aborted && (!parent || (!parent.isDestroyed()
    && activeProfileSpaceWindow(parent) === parent))
  if (!isCurrent()) return { response: cancelId, checkboxChecked: false }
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
  if (!isCurrent()) return { response: cancelId, checkboxChecked: false }
  const presentationParent = parent ? profileSpaceHost(parent) : null
  if (presentationParent?.isDestroyed()) return { response: cancelId, checkboxChecked: false }
  const result = await (presentationParent ? dialog.showMessageBox(presentationParent, options) : dialog.showMessageBox(options))
  return isCurrent() && !presentationParent?.isDestroyed() ? result : { response: cancelId, checkboxChecked: false }
}
