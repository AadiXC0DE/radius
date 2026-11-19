import type { ExternalPasswordProviderId, PasswordProviderId } from './provider-contracts'

/** Draft preferences only: neither changing an OS default nor opening a vault. */
export type PasswordSaveTarget =
  | { readonly kind: 'later' }
  | { readonly kind: 'radius-library' }
  | { readonly kind: 'external-provider'; readonly providerId: ExternalPasswordProviderId }

export interface PasswordSetupDraft {
  readonly schemaVersion: 1
  readonly saveTarget: PasswordSaveTarget
  readonly suggestionProviders: readonly PasswordProviderId[]
  /** A connection/unlock/import can never mint a scoped credential grant. */
  readonly agentAccess: 'disabled'
}

/** Native review handoff, NOT import consent or an instruction to export a vault.
 * The receiving native manager obtains source access, previews conflicts, obtains
 * explicit consent, and binds its own caller-scoped handles before any mutation.
 * Source handles, paths, auth tokens and plaintext batches never enter this API.
 */
export interface PasswordImportReviewIntent {
  readonly schemaVersion: 1
  readonly kind: 'review-password-import'
  readonly source:
    | { readonly kind: 'native-source-picker' }
    | { readonly kind: 'external-provider'; readonly providerId: ExternalPasswordProviderId }
  readonly destination: { readonly kind: 'radius-library' }
  readonly conflictPolicy: 'preserve-conflicts'
  readonly sourceDisposition: 'retain-source'
  readonly requiresNativeConsent: true
  readonly grantsAgentAccess: false
}

export type PasswordImportOwnership =
  | { readonly kind: 'radius-library'; readonly libraryId: string }
  | { readonly kind: 'profile-store'; readonly profileId: string }

/** Reported by the separate durable importer; never inferred from connection. */
export interface PasswordImportReceipt {
  readonly schemaVersion: 1
  readonly operationId: string
  readonly destination: PasswordImportOwnership
  readonly outcome: 'completed' | 'partial' | 'failed' | 'cancelled'
  readonly counts: { readonly imported: number; readonly skipped: number; readonly failed: number }
}
