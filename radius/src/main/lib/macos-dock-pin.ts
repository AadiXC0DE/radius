export const MACOS_DOCK_REPAIR_DISABLED_ENV = 'RADIUS_DISABLE_DOCK_REPAIR'

export type MacOSDockResult =
  | 'unchanged'
  | 'repaired'
  | 'pinned'
  | 'temporary-installation'
  | 'invalid-app-bundle'
  | 'preferences-unavailable'
  | 'preferences-changed'
  | 'managed-preferences'
  | 'verification-failed'
  | 'failed'
  | 'refresh-failed'
  | 'disabled'
  | 'unsupported'

export type MacOSDockBridge = {
  reconcile: (executablePath: string, allowCreate: boolean) => Promise<MacOSDockResult>
}

export function createMacOSDockReconciler(options: {
  platform: NodeJS.Platform
  isPackaged: boolean
  executablePath: () => string
  isDisabled: () => boolean
  loadBridge: () => MacOSDockBridge | null
  refreshDock: () => Promise<void>
  report: (result: MacOSDockResult) => void
}): (allowCreate?: boolean) => Promise<MacOSDockResult> {
  let pending: Promise<MacOSDockResult> | null = null

  async function reconcile(allowCreate: boolean): Promise<MacOSDockResult> {
    if (options.platform !== 'darwin' || !options.isPackaged) return 'unsupported'
    if (options.isDisabled()) return 'disabled'
    let result: MacOSDockResult
    try {
      const bridge = options.loadBridge()
      result = bridge
        ? await bridge.reconcile(options.executablePath(), allowCreate)
        : 'failed'
      if (result === 'repaired' || result === 'pinned') {
        try {
          await options.refreshDock()
        } catch {
          result = 'refresh-failed'
        }
      }
    } catch {
      result = 'failed'
    }
    try {
      options.report(result)
    } catch {
      return result
    }
    return result
  }

  return async (allowCreate = false) => {
    while (pending) {
      const result = await pending
      if (!allowCreate) return result
    }
    const operation = reconcile(allowCreate)
    pending = operation
    try {
      return await operation
    } finally {
      if (pending === operation) pending = null
    }
  }
}

export function createMacOSDockInteraction(options: {
  hasFocusedWindow: () => boolean
  confirmInstallation: () => Promise<boolean>
  moveToApplications: () => boolean
  showInstallFailure: () => Promise<void>
  showPinFailure: () => Promise<void>
}): (result: MacOSDockResult, explicit: boolean) => Promise<void> {
  let installOfferShown = false
  let pending = false
  return async (result, explicit) => {
    if (pending) return
    if (!explicit && (result !== 'temporary-installation' || installOfferShown || !options.hasFocusedWindow())) return
    pending = true
    try {
      if (result === 'temporary-installation') {
        installOfferShown = true
        if (!await options.confirmInstallation()) return
        let moved = false
        try {
          moved = options.moveToApplications()
        } catch {
          moved = false
        }
        if (!moved) await options.showInstallFailure()
      } else if (explicit && !['unchanged', 'repaired', 'pinned'].includes(result)) {
        await options.showPinFailure()
      }
    } finally {
      pending = false
    }
  }
}
