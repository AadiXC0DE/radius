import type { PasswordProviderId, PasswordProviderSnapshot } from './provider-contracts'

export const PASSWORD_PROVIDER_NAMES: Readonly<Record<PasswordProviderId, string>> = {
  radius: 'Radius Passwords',
  'apple-passwords': 'Apple Passwords',
  '1password': '1Password',
  bitwarden: 'Bitwarden',
  aside: 'Aside',
}

/** Support/status copy only. This never implies consent or creates an action. */
export function passwordProviderStatus(snapshot: PasswordProviderSnapshot): { value: string; description: string } {
  if (snapshot.providerId === 'radius' && snapshot.ownership !== 'canonical-library') return {
    value: 'Profile storage',
    description: 'Saved logins remain in their original browser Profiles. A shared Radius library is not available in this build.',
  }
  if (snapshot.pending) return { value: 'Checking', description: 'Waiting for the native provider. No password import or agent permission is granted.' }
  if (snapshot.reconciliationRequired) return { value: 'Needs verification', description: 'The provider state changed. Verify it again before use.' }
  const connect = snapshot.capabilities.connect
  if (snapshot.connection === 'approval-pending' || (connect.status !== 'supported' && connect.reason === 'approval-required')) return {
    value: 'Approval required', description: 'The native integration requires provider approval before it can connect.',
  }
  if (snapshot.verification !== 'native-verified' || connect.status !== 'supported') return {
    value: 'Not available', description: 'This build has no verified connection to this provider. Importing saved logins is a separate action.',
  }
  if (snapshot.connection === 'connected-ready') return { value: 'Connected', description: 'Passwords stay with this provider. Supported actions still require their own authorization.' }
  if (snapshot.connection === 'connected-locked') return { value: 'Locked', description: 'Unlock in the provider before using a supported action.' }
  return { value: 'Not connected', description: 'Connecting this provider is separate from importing its passwords into Radius.' }
}
