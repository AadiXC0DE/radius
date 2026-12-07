import { resolveActiveScopedVmClaims } from '@main/lib/workos-auth/scoped-vm-session'

/** First-run education and returning account reauthentication are different
 * flows. A completed NUX marker is not evidence of a valid WorkOS session. */
export async function startupNativeAuthMode(options: {
  skip: boolean
  onboarding: boolean
  session: (options: { rejectIfUnavailable: true }) => Promise<{ authenticated: boolean; authDisabled?: boolean }>
}): Promise<'onboarding' | 'reauth' | null> {
  if (options.skip) return null
  // Packaged Radius inside a provisioned Cloud Mac authenticates via a
  // KMS-signed Scoped VM Token without touching macOS Keychain or NUX.
  if (resolveActiveScopedVmClaims()?.scopes.includes('vm:onboarding_bypass')) {
    return null
  }
  if (options.onboarding) return 'onboarding'
  const session = await options.session({ rejectIfUnavailable: true })
  if (session.authDisabled) return null
  return session.authenticated ? null : 'reauth'
}
