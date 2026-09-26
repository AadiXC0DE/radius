import { execFile } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'
import { app, BrowserWindow, dialog } from 'electron'
import type { MessageBoxOptions } from 'electron'
import { loadNativeModule } from './native/load-native-module'
import { withSentryMain } from './observability/sentry-runtime'
import {
  createMacOSDockReconciler,
  createMacOSDockInteraction,
  MACOS_DOCK_REPAIR_DISABLED_ENV,
  type MacOSDockBridge,
} from './macos-dock-pin'

const execFileAsync = promisify(execFile)
const reconcileDock = createMacOSDockReconciler({
  platform: process.platform,
  isPackaged: app.isPackaged,
  executablePath: () => app.getPath('exe'),
  isDisabled: () => process.env[MACOS_DOCK_REPAIR_DISABLED_ENV] === '1',
  loadBridge: () => loadNativeModule<MacOSDockBridge>('macos-dock', 'dock_bridge.node'),
  refreshDock: async () => {
    await execFileAsync('/usr/bin/killall', ['-u', userInfo().username, 'Dock'], { timeout: 5_000 })
  },
  report: (outcome) => {
    if (outcome === 'unchanged' || outcome === 'temporary-installation') return
    withSentryMain((sentry) => {
      sentry.captureMessage('macOS Dock reconciliation', {
        level: outcome === 'repaired' || outcome === 'pinned' ? 'info' : 'warning',
        tags: { 'dock.outcome': outcome, 'dock.repairVersion': '1' },
      })
    })
  },
})

async function showMessage(options: MessageBoxOptions): Promise<number> {
  const parent = BrowserWindow.getFocusedWindow()
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  return result.response
}

const handleResult = createMacOSDockInteraction({
  hasFocusedWindow: () => Boolean(BrowserWindow.getFocusedWindow()),
  confirmInstallation: async () => (await showMessage({
    type: 'question',
    message: 'Move Radius to Applications?',
    detail: 'Radius is running from an installer or another temporary location. Install it before keeping it in the Dock. Radius will quit and reopen; then choose “Keep Radius in Dock…” from the Radius menu if you want a new shortcut.',
    buttons: ['Move to Applications', 'Not Now'],
    defaultId: 0,
    cancelId: 1,
  })) === 0,
  moveToApplications: () => app.moveToApplicationsFolder({ conflictHandler: () => false }),
  showInstallFailure: async () => {
    await showMessage({
      type: 'info',
      message: 'Radius was not moved',
      detail: 'If Radius is already in Applications, open that copy instead. Otherwise, copy Radius to Applications in Finder and open it there. No existing installation was replaced.',
      buttons: ['OK'],
    })
  },
  showPinFailure: async () => {
    await showMessage({
      type: 'info',
      message: 'The Dock shortcut could not be updated automatically',
      detail: 'Open your installed Radius app, then Control-click its Dock icon and choose Options → Keep in Dock. If an old question-mark shortcut remains, drag only that shortcut out of the Dock.',
      buttons: ['OK'],
    })
  },
})

export function scheduleMacOSDockRepair(): void {
  setImmediate(() => {
    void reconcileDock().then((result) => handleResult(result, false)).catch(() => {})
  })
}

export function keepRadiusInDock(): void {
  void reconcileDock(true).then((result) => handleResult(result, true)).catch(() => {})
}
