import { PASSWORD_PROVIDER_IDS, canUsePasswordProviderOperation, isExternalPasswordProviderId } from '../../../shared/passwords/provider-contracts'
import type { PasswordProviderId, PasswordProviderSnapshot } from '../../../shared/passwords/provider-contracts'
import type {
  PasswordImportReviewIntent, PasswordSaveTarget, PasswordSetupDraft,
} from '../../../shared/passwords/setup-contracts'

/** Intentionally read-only dependency: draft changes cannot invoke native setup,
 * import credentials, change system defaults, or grant agent permissions.
 */
export interface PasswordSetupCapabilities {
  getSnapshot(providerId: PasswordProviderId): PasswordProviderSnapshot
}

export class PasswordSetupCoordinator {
  private draft: PasswordSetupDraft = {
    schemaVersion: 1, saveTarget: { kind: 'later' }, suggestionProviders: [], agentAccess: 'disabled',
  }

  constructor(private readonly providers: PasswordSetupCapabilities) {}

  getDraft(): PasswordSetupDraft { return structuredClone(this.draft) }

  /** Selection is a preference draft, not a claim that saving is working. Use
   * isSaveTargetReady plus the provider snapshot to render its actual status.
   */
  selectSaveTarget(target: PasswordSaveTarget): void {
    if (target.kind === 'later' || target.kind === 'radius-library') {
      this.draft = { ...this.draft, saveTarget: { kind: target.kind } }
    } else if (target.kind === 'external-provider' && isExternalPasswordProviderId(target.providerId)) {
      this.draft = { ...this.draft, saveTarget: { kind: 'external-provider', providerId: target.providerId } }
    } else throw new Error('invalid-password-save-target')
  }

  selectSuggestionProviders(providerIds: readonly PasswordProviderId[]): void {
    if (providerIds.some(id => !PASSWORD_PROVIDER_IDS.includes(id))) throw new Error('invalid-password-provider')
    this.draft = { ...this.draft, suggestionProviders: [...new Set(providerIds)] }
  }

  isSaveTargetReady(): boolean {
    const target = this.draft.saveTarget
    if (target.kind === 'later') return false
    const snapshot = this.providers.getSnapshot(target.kind === 'radius-library' ? 'radius' : target.providerId)
    return (target.kind !== 'radius-library' || snapshot.ownership === 'canonical-library')
      && canUsePasswordProviderOperation(snapshot, 'save')
  }

  /** Merely opens the separate reviewed native importer; never connects or
   * exports a provider, grants consent, or reruns a previous import operation.
   */
  createImportReviewIntent(source: PasswordImportReviewIntent['source']):
    | { readonly outcome: 'ready'; readonly intent: PasswordImportReviewIntent }
    | { readonly outcome: 'unavailable'; readonly reason: 'canonical-library-unavailable' | 'import-unavailable' } {
    const radius = this.providers.getSnapshot('radius')
    if (radius.ownership !== 'canonical-library') return { outcome: 'unavailable', reason: 'canonical-library-unavailable' }
    if (!canUsePasswordProviderOperation(radius, 'import')) return { outcome: 'unavailable', reason: 'import-unavailable' }
    if (source.kind !== 'native-source-picker' && (source.kind !== 'external-provider'
      || !isExternalPasswordProviderId(source.providerId))) {
      throw new Error('invalid-password-import-source')
    }
    return {
      outcome: 'ready',
      intent: {
        schemaVersion: 1, kind: 'review-password-import',
        source: source.kind === 'native-source-picker' ? { kind: source.kind }
          : { kind: source.kind, providerId: source.providerId },
        destination: { kind: 'radius-library' }, conflictPolicy: 'preserve-conflicts',
        sourceDisposition: 'retain-source', requiresNativeConsent: true, grantsAgentAccess: false,
      },
    }
  }
}
