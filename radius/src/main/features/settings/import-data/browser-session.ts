import type { BrowserShellProfileRecord } from '@shared/profiles/contracts'
import type { BrowserImportWizardOptions } from '@main/features/profiles/import/browser-import-dialog'
import type { BrowserImportWizardOutcome } from '@main/features/nux/nux-import-coordinator'
import type { BrowserImportOutcome } from '@main/features/nux/nux-import-outcome'
import type { MacNativeSettingsBridge, NativeNuxWindowData } from '../native-settings-bridge'

type Dependencies = {
  bridge: Pick<MacNativeSettingsBridge, 'showNuxInSettingsWindow' | 'closeBrowserImportDialog' | 'closeNuxWindow' | 'focusNuxWindow'>
  runWizard: (options: BrowserImportWizardOptions) => Promise<BrowserImportWizardOutcome>
  reportOutcome: (outcome: BrowserImportOutcome) => Promise<void>
  assets?: NativeNuxWindowData['assets']
}

let running = false

/** Reuse the NUX import pages, not the onboarding/default-profile lifecycle. */
export async function runSettingsBrowserImport({ bridge, runWizard, reportOutcome, assets }: Dependencies): Promise<BrowserShellProfileRecord[]> {
  if (running) {
    bridge.focusNuxWindow()
    return []
  }
  running = true
  let current = true
  let ownsHost = false
  try {
    ownsHost = bridge.showNuxInSettingsWindow({ phase: 'import', assets }, {
      onClose: () => { current = false; ownsHost = false },
    })
    if (!ownsHost) throw new Error('Unable to open import. Finish any active onboarding or import, then try again.')
    const result = await runWizard({ presentationMode: 'nux', isCurrent: () => current })
    if (!current) return []
    if (result.outcome.status === 'completed' || result.outcome.status === 'failed' || result.outcome.status === 'partial') {
      await reportOutcome(result.outcome)
    }
    return result.profiles
  } catch (error) {
    // Closing the host invalidates asynchronous discovery and source reads.
    // Their ownership guard rejects intentionally; that is cancellation.
    if (!current) return []
    throw error
  } finally {
    current = false
    try {
      if (ownsHost) {
        try { bridge.closeBrowserImportDialog() } finally { bridge.closeNuxWindow() }
      }
    } finally { running = false }
  }
}
