import { randomUUID } from 'node:crypto'
import { app, BrowserWindow, dialog, nativeTheme, type Event, type WebContents } from 'electron'
import { loadNativeModule } from '@main/lib/native/load-native-module'
import { profileSpaceHost } from '@main/features/profiles/window-manager/profile-space-presentation'
import { isUpdateProgressWindow, setUpdateProgressWindowSuppressed } from './update-progress-window'
import { RestartCoordinator, type RestartView, type RestartWindow } from './restart-coordinator'

type PreflightWindow = BrowserWindow & {
  prepareBrowserWindowClose(): Promise<boolean>
  isBrowserWindowClosePrepared(): boolean
  cancelBrowserWindowClosePreparation(): void
  replyBrowserWindowClosePrompt(tabId: number, requestId: string, accepted: boolean): void
  getBrowserTab(id: number): { webContents?: WebContents } | null
}
type NativeModal = {
  showWorktreeDeleteDialog(id: string, handle: Buffer, payload: string, reply: (action: string) => void): boolean
  updateWorktreeDialog(id: string, payload: string): boolean
  hideWorktreeDeleteDialog(id: string): boolean
}

export function restartModalPayload(view: RestartView) {
  const scope = 'This applies to every tab and Space in Radius.'
  const blocked = view.blockers.slice(0, 8).map(label => `• ${label.slice(0, 140)}`).join('\n')
    + (view.blockers.length > 8 ? `\n…and ${view.blockers.length - 8} more.` : '')
  const content = {
    confirm: ['Restart Radius to update?', `Your saved workspace will reopen afterward. Private tabs won’t be restored, and running tasks will stop. We’ll ask before discarding unsaved changes.\n\n${scope}`, 'Restart Radius', 'Cancel'],
    preparing: ['Preparing to restart Radius…', 'Checking all tabs and saving your workspace. Nothing has been closed.', 'Preparing…', 'Cancel restart'],
    attention: ['Discard unsaved changes?', `This will discard unsaved changes in ALL tabs and Spaces, including any further tabs that request confirmation. Cancel to keep editing.\n\nNeeds attention:\n${blocked}`, 'Discard and restart', 'Cancel restart'],
    stalled: ['Restart paused', `${view.detail ?? 'A tab is not responding.'}\n${blocked}\n\nNothing has been closed. You can wait or cancel the entire restart.`, 'Wait', 'Cancel restart'],
    approved: ['Restarting Radius…', 'All tabs and Spaces are ready. Radius will reopen after the update.', 'Restarting…', ''],
    cancelled: ['Restart cancelled', 'Your workspace is still open. The update is downloaded and ready whenever you are.', 'Done', ''],
    failed: ['Radius could not restart', `${view.detail ?? 'A tab could not finish preparing.'}\n\nThe downloaded update is still available.`, 'Done', ''],
  }[view.phase]
  return {
    title: content[0], detail: content[1], primaryLabel: content[2],
    ...(content[3] ? { cancelLabel: content[3] } : {}),
    primaryEnabled: !['preparing', 'approved'].includes(view.phase),
    primaryKind: view.phase === 'attention' ? 'danger' : 'primary',
    defaultAction: content[3] ? 'cancel' : 'primary',
    actionRevision: view.revision, persistentActions: true,
    appearance: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
    presentationScope: 'window', dialogStyle: 'settings-modal',
    acceptsReturnKey: true, trapsFocus: true, dismissesOnOutsideClick: false,
  }
}

let labelForWindow: (window: BrowserWindow) => string = () => 'Browser window'
export function configureRestartModal(options: { labelForWindow: typeof labelForWindow }): void {
  labelForWindow = options.labelForWindow
}
let modal: { id: string; parent: BrowserWindow; native: NativeModal } | null = null
let releaseWindows: (() => void) | null = null
const participatingWindows = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed() && !isUpdateProgressWindow(w))

export const globalRestart = new RestartCoordinator({
  unchanged: windows => {
    const current = participatingWindows()
    return current.length === windows.length && current.every(w => windows.some(candidate => candidate.id === w.id))
  },
  publish: view => {
    if (!view) {
      const previous = modal
      modal = null
      previous?.native.hideWorktreeDeleteDialog(previous.id)
      releaseWindows?.()
      releaseWindows = null
      setUpdateProgressWindowSuppressed(false)
      return
    }
    if (!modal) return
    if (!modal.native.updateWorktreeDialog(modal.id, JSON.stringify(restartModalPayload(view)))) {
      // A closed host/addon failure must cancel preflight, not authorize unload.
      queueMicrotask(() => { globalRestart.fail('The restart dialog closed. No restart was performed.'); globalRestart.dismiss() })
    }
    if (view.phase === 'cancelled' || view.phase === 'failed') {
      releaseWindows?.()
      releaseWindows = null
    }
  },
})

export async function prepareGlobalRestart(persist: (signal: AbortSignal) => Promise<void>, version?: string): Promise<boolean> {
  if (globalRestart.active) {
    modal?.parent.focus()
    return false
  }
  const windows = participatingWindows()
  const focused = BrowserWindow.getFocusedWindow()
  const parent = focused ? profileSpaceHost(focused) : windows.map(profileSpaceHost).find(w => w.isVisible())
  const native = loadNativeModule<NativeModal>('macos-worktree-delete-dialog', 'worktree_delete_dialog_bridge.node')
  const supported = windows.every(w => {
    const candidate = w as Partial<PreflightWindow>
    return typeof candidate.prepareBrowserWindowClose === 'function'
      && typeof candidate.isBrowserWindowClosePrepared === 'function'
      && typeof candidate.cancelBrowserWindowClosePreparation === 'function'
      && typeof candidate.replyBrowserWindowClosePrompt === 'function'
  })
  if (!parent || parent.isDestroyed() || !native?.updateWorktreeDialog || !supported) {
    const options = { type: 'error' as const, message: 'Radius could not prepare the restart',
      detail: 'This build is missing safe app-wide restart support. Your workspace has not been closed. The downloaded update is still available.',
      buttons: ['OK'], defaultId: 0, cancelId: 0, noLink: true }
    if (parent && !parent.isDestroyed()) await dialog.showMessageBox(parent, options)
    else await dialog.showMessageBox(options)
    return false
  }
  setUpdateProgressWindowSuppressed(true)
  const cleanups: Array<() => void> = []
  const cohort: RestartWindow[] = windows.map(window => {
    const w = window as PreflightWindow
    const prompt = (event: Event, tabId: number, requestId: string) => {
      event.preventDefault()
      if (typeof requestId !== 'string' || !requestId) {
        globalRestart.fail('This build is missing safe restart prompt identities. Nothing was closed.')
        return
      }
      const tab = w.getBrowserTab(tabId)
      const title = tab?.webContents?.getTitle() || 'Untitled tab'
      const reply = globalRestart.requestUnload(w.id, `${w.id}:${requestId}`, `${labelForWindow(w)} → ${title}`)
      void (reply ?? Promise.resolve(false)).then(accepted => {
        if (!w.isDestroyed()) w.replyBrowserWindowClosePrompt(tabId, requestId, accepted)
      })
    }
    // The custom AppKit modal owns this close command until handoff. Other
    // physical windows are disabled; their native session ownership is intact.
    const close = (event: Event) => { if (!globalRestart.committing) event.preventDefault() }
    const cancelled = () => globalRestart.fail('A tab changed before Radius could close. The restart was cancelled.')
    w.on('close', close)
    w.on('browser-window-close-cancelled' as 'close', cancelled)
    w.on('browser-window-close-preflight-prompt' as 'close', prompt as never)
    // On macOS disabling a hidden retained Space creates a native sheet and
    // can surface its backing window. Only disable visible physical windows.
    const disable = w !== parent && w.isVisible() && w.isEnabled()
    if (disable) w.setEnabled(false)
    cleanups.push(() => {
      w.removeListener('close', close)
      w.removeListener('browser-window-close-cancelled' as 'close', cancelled)
      w.removeListener('browser-window-close-preflight-prompt' as 'close', prompt as never)
      if (!w.isDestroyed() && disable) w.setEnabled(true)
    })
    return { id: w.id, label: labelForWindow(w),
      prepare: () => w.prepareBrowserWindowClose(),
      valid: () => !w.isDestroyed() && w.isBrowserWindowClosePrepared(),
      cancel: () => { if (!w.isDestroyed()) w.cancelBrowserWindowClosePreparation() },
    }
  })
  const created = () => globalRestart.fail('A window opened while preparing. Nothing was closed. Try again.')
  app.on('browser-window-created', created)
  cleanups.push(() => app.removeListener('browser-window-created', created))
  releaseWindows = () => { for (const cleanup of cleanups.splice(0)) cleanup() }
  const id = `global-restart-${randomUUID()}`
  // The first publish happens before native show. All subsequent transitions
  // update the same overlay, with revision-fenced button callbacks.
  const result = globalRestart.start(cohort, persist, version)
  const firstView = globalRestart.snapshot()
  if (!firstView) { globalRestart.dismiss(); return false }
  modal = { id, parent, native }
  const shown = native.showWorktreeDeleteDialog(id, parent.getNativeWindowHandle(), JSON.stringify(restartModalPayload(firstView)), action => {
    if (modal?.id !== id) return
    if (action === 'dismiss') {
      if (!globalRestart.committing) globalRestart.fail('The restart dialog closed. Nothing was closed.')
      globalRestart.dismiss()
      return
    }
    try {
      const parsed = JSON.parse(action) as { decision: 'accept' | 'cancel'; revision: number }
      if (parsed.decision === 'accept' || parsed.decision === 'cancel') globalRestart.action(parsed.decision, parsed.revision)
    } catch { globalRestart.fail('Unable to read the restart decision. Nothing was closed.') }
  })
  if (!shown) { globalRestart.fail('Unable to show the restart dialog.'); globalRestart.dismiss() }
  return result
}
