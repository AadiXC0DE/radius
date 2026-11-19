import { randomUUID } from 'node:crypto'
import type { PasswordSetupCapabilities } from '../passwords/password-setup-coordinator'
import type { NuxPasswordSetupAction, NuxPasswordSetupSnapshot } from '../../../shared/nux/password-setup'
import { ApplePasswordImportService } from './apple-password-import-service'
import { nuxImportResultMessage, type BrowserImportOutcome } from './nux-import-outcome'

/** Kept for main-call-site compatibility. Provider metadata cannot enable import. */
export type NuxPasswordCapabilities = PasswordSetupCapabilities & { subscribe?: (listener: () => void) => () => void }

export class NuxPasswordSetup {
  readonly sessionId: string
  private readonly appleImport = new ApplePasswordImportService()
  private revision = 0
  private disposed = false
  private visible = false
  private busy = false
  private view: NuxPasswordSetupSnapshot['view'] = 'apple-import'
  private error = ''
  private readonly importSummary: NuxPasswordSetupSnapshot['importSummary']

  constructor(options: {
    capabilities?: NuxPasswordCapabilities
    importOutcome?: BrowserImportOutcome
    onChange?: () => void
    sessionId?: string
  } = {}) {
    this.sessionId = options.sessionId ?? randomUUID()
    this.importSummary = options.importOutcome ? nuxImportResultMessage(options.importOutcome) : {
      message: 'Browser import', detail: 'Nothing imported. You can import later in Settings.',
    }
  }

  snapshot(): NuxPasswordSetupSnapshot {
    return {
      schemaVersion: 2, sessionId: this.sessionId, revision: this.revision,
      view: this.view, busy: this.busy, canContinue: !this.disposed && !this.busy,
      appleImport: this.appleImport.snapshot(), importSummary: { ...this.importSummary }, error: this.error,
    }
  }

  /** Back and re-entry are presentation only. Skip uses main's existing guarded
   * continuation to default-browser setup. No operation can claim a successful import. */
  handle(action: NuxPasswordSetupAction): { kind: 'ignored' | 'render' } | { kind: 'continue'; finish: () => boolean; fail: () => boolean } {
    if (this.disposed || action.sessionId !== this.sessionId) return { kind: 'ignored' }
    if (action.operation === 'show') { this.visible = true; this.busy = false; this.view = 'apple-import' }
    else if (!this.visible || this.busy) return { kind: 'ignored' }
    this.revision++
    this.error = ''
    switch (action.operation) {
      case 'show': return { kind: 'render' }
      // Main owns Back -> appearance. If called directly, remain on Apple import;
      // the old browser-import summary must not re-enter this phase.
      case 'back': return { kind: 'render' }
      case 'show-choices': this.view = 'apple-import'; return { kind: 'render' }
      case 'cancel-import': return { kind: 'render' }
      case 'choose-file':
        this.appleImport.chooseFile()
        this.error = 'Password import is unavailable in this build. Choose Skip to continue.'
        return { kind: 'render' }
      case 'confirm-import':
        this.appleImport.confirmImport()
        this.error = 'No passwords were imported. Choose Skip to continue.'
        return { kind: 'render' }
      case 'continue':
        this.error = 'Choose Skip to continue without importing passwords.'
        return { kind: 'render' }
      case 'skip':
      case 'later': break
      default: return { kind: 'ignored' }
    }
    this.busy = true
    const revision = this.revision
    return { kind: 'continue', finish: () => {
      if (this.disposed || !this.busy || this.revision !== revision) return false
      this.busy = false
      this.visible = false
      this.revision++
      return true
    }, fail: () => {
      if (this.disposed || !this.busy || this.revision !== revision) return false
      this.busy = false
      this.revision++
      this.error = 'Couldn’t continue. Try again.'
      return true
    } }
  }

  dispose(): void { this.disposed = true; this.visible = false; this.busy = false; this.revision++ }
}
