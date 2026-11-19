import {
  PASSWORD_PROVIDER_IDS, PASSWORD_PROVIDER_OPERATIONS,
} from './provider-contracts'
import type {
  PasswordCapabilityReason, PasswordProviderCapabilities, PasswordProviderId, PasswordProviderSnapshot,
} from './provider-contracts'

export function unavailablePasswordCapabilities(
  reason: PasswordCapabilityReason = 'native-adapter-missing',
): PasswordProviderCapabilities {
  return Object.fromEntries(PASSWORD_PROVIDER_OPERATIONS.map(operation => [operation, {
    status: operation === 'agent-use' || reason === 'canonical-library-unavailable' ? 'unavailable' : 'unverified',
    reason: operation === 'agent-use' ? 'agent-security-gate' : reason,
  }])) as PasswordProviderCapabilities
}

export function createUnavailablePasswordProviderSnapshot(
  providerId: PasswordProviderId,
  reason: PasswordCapabilityReason = 'native-adapter-missing',
): PasswordProviderSnapshot {
  return {
    schemaVersion: 1, providerId, revision: 0, verification: 'unverified',
    installation: 'unknown', ownership: providerId === 'radius' ? 'unavailable' : 'external-vault',
    connection: 'unsupported', capabilities: unavailablePasswordCapabilities(
      providerId === 'radius' && reason === 'native-adapter-missing' ? 'canonical-library-unavailable' : reason,
    ),
    pending: null, reconciliationRequired: false, error: null,
  }
}

/** Safe static Settings/NUX integration today: no IO, app detection, native
 * initialization, profile metadata enumeration or implicit provider support.
 * Fresh objects each call; callers may serialize them directly into snapshots.
 */
export function getDefaultPasswordProviderSnapshots(): readonly PasswordProviderSnapshot[] {
  return PASSWORD_PROVIDER_IDS.map(providerId => createUnavailablePasswordProviderSnapshot(providerId))
}
