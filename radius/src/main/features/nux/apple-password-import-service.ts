import type { ApplePasswordImportSnapshot } from '../../../shared/nux/password-setup'

/** Fail-closed adapter for the shipped 44.2.0-sandbox.2.0.34 engine.
 *
 * Its session.importPasswords writes a profile store, not the canonical vault.
 * The separate canonical-library lifecycle fixture requires a different engine
 * and its testing-only API explicitly reports productionReady: false.
 *
 * There is deliberately no picker, filesystem access, CSV parser, or injected
 * provider capability here. Do not collect a plaintext export we cannot import.
 * A future native adapter must own an explicit OS picker, local-file parsing,
 * opaque review handles, consent, duplicate/conflict review, canonical commit,
 * and cancellation/cleanup before this boundary can enable either action.
 */
export class ApplePasswordImportService {
  snapshot(): ApplePasswordImportSnapshot {
    return {
      source: 'apple-passwords', destination: 'radius-library',
      state: 'unavailable', reason: 'canonical-import-unavailable',
      canChooseFile: false, canConfirmImport: false,
      message: 'Import into Radius Passwords isn’t available in this build.',
      detail: 'Your passwords stay in Apple Passwords. No export is needed.',
    }
  }

  /** No arguments: a caller cannot hand this adapter a plaintext file or record. */
  chooseFile(): { outcome: 'unavailable'; reason: 'canonical-import-unavailable' } {
    return { outcome: 'unavailable', reason: 'canonical-import-unavailable' }
  }

  confirmImport(): { outcome: 'unavailable'; reason: 'canonical-import-unavailable' } {
    return { outcome: 'unavailable', reason: 'canonical-import-unavailable' }
  }
}
