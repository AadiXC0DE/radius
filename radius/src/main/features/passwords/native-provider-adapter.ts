import type {
  PasswordConnectionState, PasswordProviderCapabilities, PasswordProviderCommand,
  PasswordProviderId, PasswordProviderOwnership, PasswordProviderSnapshot, PasswordSetupError,
} from '../../../shared/passwords/provider-contracts'

/** Supplied by trusted main-process build metadata, never a Settings action. */
export interface PasswordProviderBuildIdentity {
  readonly applicationId: string
  readonly buildId: string
  readonly platform: 'darwin' | 'win32' | 'linux'
  readonly distribution: 'signed' | 'development' | 'unsigned'
}

/** A native adapter attests ONLY operations proven for this exact build and
 * installed provider version. The registry cannot itself prove signing/approval.
 * A new version/removal/lock/policy event must invalidate and refresh the registry.
 */
export interface NativePasswordProviderReport {
  readonly schemaVersion: 1
  readonly providerId: PasswordProviderId
  readonly build: PasswordProviderBuildIdentity
  readonly installation: PasswordProviderSnapshot['installation']
  readonly ownership: PasswordProviderOwnership
  readonly connection: PasswordConnectionState
  readonly capabilities: Partial<PasswordProviderCapabilities>
}

export interface NativePasswordProviderContext {
  readonly providerId: PasswordProviderId
  readonly operationId: number
  readonly signal: AbortSignal
}

export type NativePasswordProviderResult =
  | { readonly outcome: 'completed'; readonly report: NativePasswordProviderReport }
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'failed'; readonly error: PasswordSetupError }

export interface NativePasswordProviderAdapter {
  readonly providerId: PasswordProviderId
  /** Non-interactive metadata only. Must not unlock, connect, read credentials,
   * install software or request OS permissions. Reconcile earlier cancellation
   * before returning; a late cancelled action must not mutate after this probe.
   */
  probe(context: NativePasswordProviderContext): Promise<NativePasswordProviderReport>
  /** Called only by explicit trusted UI commands. Native must authenticate the
   * caller/presenter and enforce policy again; operation IDs confer no authority.
   * Cancel on abort/owner destruction and suppress late native side effects.
   * Authentication, tokens and secure input remain native-to-native. Disconnect
   * detaches Radius only; never delete/export the provider vault or change OS defaults.
   * Missing command implementations stay unavailable even if a report claims support.
   */
  readonly commands: Partial<Record<PasswordProviderCommand, (
    context: NativePasswordProviderContext,
    progress: (state: 'approval-pending' | 'needs-user-authentication') => void,
  ) => Promise<NativePasswordProviderResult>>>
}
