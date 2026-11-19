/** Metadata-only contract for native Settings and NUX. No credentials or auth tokens. */
export const PASSWORD_PROVIDER_IDS = ['radius', 'apple-passwords', '1password', 'bitwarden', 'aside'] as const
export type PasswordProviderId = typeof PASSWORD_PROVIDER_IDS[number]
export type ExternalPasswordProviderId = Exclude<PasswordProviderId, 'radius'>

export function isExternalPasswordProviderId(value: unknown): value is ExternalPasswordProviderId {
  return typeof value === 'string' && value !== 'radius'
    && PASSWORD_PROVIDER_IDS.includes(value as PasswordProviderId)
}

export const PASSWORD_PROVIDER_OPERATIONS = [
  'detect', 'install', 'connect', 'unlock', 'interactive-fill', 'save', 'update',
  'verification-code-fill', 'passkey-create', 'passkey-use', 'agent-use',
  'disconnect', 'manage', 'import',
] as const
export type PasswordProviderOperation = typeof PASSWORD_PROVIDER_OPERATIONS[number]

export const PASSWORD_CAPABILITY_REASONS = [
  'native-adapter-missing', 'not-verified', 'build-not-verified', 'unsupported-platform',
  'unsupported-version', 'approval-required', 'installation-required',
  'extension-required', 'provider-removed', 'native-service-unavailable',
  'canonical-library-unavailable', 'operation-not-supported', 'agent-security-gate',
  'policy-denied',
] as const
export type PasswordCapabilityReason = typeof PASSWORD_CAPABILITY_REASONS[number]
export type PasswordOperationCapability =
  | { readonly status: 'supported'; readonly reason: 'native-verified' }
  | { readonly status: 'unavailable' | 'unverified'; readonly reason: PasswordCapabilityReason }
export type PasswordProviderCapabilities = Readonly<Record<PasswordProviderOperation, PasswordOperationCapability>>

export const PASSWORD_CONNECTION_STATES = [
  'absent', 'detected', 'unsupported', 'approval-pending', 'disconnected',
  'connecting', 'needs-user-authentication', 'connected-locked', 'connected-ready',
  'unlocking', 'disconnecting', 'failed', 'cancelled', 'removed',
] as const
export type PasswordConnectionState = typeof PASSWORD_CONNECTION_STATES[number]
export type PasswordProviderCommand = 'connect' | 'unlock' | 'disconnect'
export type PasswordProviderAction = 'refresh' | PasswordProviderCommand

export const PASSWORD_SETUP_ERRORS = [
  'native-service-unavailable', 'invalid-native-report', 'authentication-unavailable',
  'denied', 'locked', 'storage-unavailable', 'retryable-io', 'unsupported-version',
] as const
export type PasswordSetupError = typeof PASSWORD_SETUP_ERRORS[number]

export type PasswordProviderOwnership =
  | 'canonical-library'
  | 'profile-stores'
  | 'external-vault'
  | 'unavailable'

export interface PasswordProviderSnapshot {
  readonly schemaVersion: 1
  readonly providerId: PasswordProviderId
  readonly revision: number
  readonly verification: 'unverified' | 'native-verified'
  readonly installation: 'unknown' | 'absent' | 'app-only' | 'extension-only' | 'installed' | 'removed'
  readonly ownership: PasswordProviderOwnership
  readonly connection: PasswordConnectionState
  readonly capabilities: PasswordProviderCapabilities
  readonly pending: { readonly operationId: number; readonly action: PasswordProviderAction } | null
  /** After interruption/failure, refresh native state before permitting another command. */
  readonly reconciliationRequired: boolean
  readonly error: PasswordSetupError | null
}

export type PasswordProviderActionResult =
  | { readonly outcome: 'completed'; readonly operationId: number; readonly snapshot: PasswordProviderSnapshot }
  | { readonly outcome: 'cancelled' | 'superseded' | 'disposed'; readonly operationId: number }
  | { readonly outcome: 'failed'; readonly operationId: number; readonly error: PasswordSetupError }
  | { readonly outcome: 'rejected'; readonly reason: PasswordCapabilityReason | 'busy' | 'refresh-required' | 'invalid-state' | 'disposed' }

/** Capability is support, not authorization; native policy must still approve each use. */
export function canUsePasswordProviderOperation(
  snapshot: PasswordProviderSnapshot,
  operation: PasswordProviderOperation,
): boolean {
  if (snapshot.verification !== 'native-verified' || snapshot.pending || snapshot.reconciliationRequired
    || snapshot.capabilities[operation].status !== 'supported') return false
  // Presentation gate only, not enforcement against other browser/harness APIs.
  if (operation === 'agent-use') return false // P5 is intentionally not enabled by this setup API.
  if (operation === 'detect' || operation === 'install') return true
  if (operation === 'disconnect') return ['connected-ready', 'connected-locked', 'needs-user-authentication', 'approval-pending'].includes(snapshot.connection)
  if (operation === 'connect') return ['detected', 'disconnected', 'cancelled', 'approval-pending', 'needs-user-authentication'].includes(snapshot.connection)
  if (operation === 'unlock') return ['connected-locked', 'needs-user-authentication'].includes(snapshot.connection)
  return snapshot.connection === 'connected-ready'
}
