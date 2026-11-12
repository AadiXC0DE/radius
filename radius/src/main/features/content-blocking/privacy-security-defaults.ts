type PrefControl = { controlState?: string; userModifiable?: boolean }
type PrivacySecurityPatch = { webrtcIpHandlingPolicy?: string; httpsFirstMode?: string; secureDnsMode?: string }
type PrivacySecuritySession = {
  getPrivacySecurityPrefs?: () => {
    webrtcIpHandlingPolicy?: string
    webrtcIpHandlingPolicyPref?: PrefControl
    httpsFirstMode?: string
    httpsOnlyModePref?: PrefControl
    httpsFirstBalancedModePref?: PrefControl
    secureDnsMode?: string
    secureDnsModePref?: PrefControl
  }
  setPrivacySecurityPrefs?: (patch: PrivacySecurityPatch) => boolean
}

// Chromium's default lets a page's WebRTC code enumerate every network
// interface, so a site learns the machine's local addresses without asking.
// This policy limits WebRTC to the interface the default route uses, as
// Chromium's own "default public interface only" setting does. Calls and
// screen sharing keep working. It is a privacy default, not a way to hide from
// anti-fraud scripts: nothing is blocked or spoofed.
export const RADIUS_WEBRTC_IP_HANDLING_POLICY = 'default_public_interface_only'

// The fork's balanced mode upgrades only typed and bookmarked navigations to
// HTTPS; link clicks and redirects pass through. When the HTTPS attempt fails
// Radius shows its fallback interstitial (security-interstitials.ts).
export const RADIUS_HTTPS_FIRST_MODE = 'balanced'

export const SECURE_DNS_MODES = ['off', 'automatic', 'secure'] as const
export type SecureDnsMode = (typeof SECURE_DNS_MODES)[number]

function managed(control: PrefControl | undefined): boolean {
  return control?.userModifiable === false
    || control?.controlState === 'policy-controlled'
    || control?.controlState === 'extension-controlled'
}

// Moves a session that is still on Chromium's defaults to Radius's. A value
// already changed, or one controlled by an extension or enterprise policy, is
// left alone, and Electron builds without the privacy prefs API are skipped.
// Radius has no settings UI for these two yet; when it gains one, the user's
// choice must be recorded so "disabled" is not mistaken for "never set".
export function applyPrivacySecurityDefaults(browserSession: PrivacySecuritySession): boolean {
  const prefs = browserSession.getPrivacySecurityPrefs?.()
  if (!prefs) return false
  const patch: PrivacySecurityPatch = {}
  if (prefs.webrtcIpHandlingPolicy === 'default' && !managed(prefs.webrtcIpHandlingPolicyPref)) {
    patch.webrtcIpHandlingPolicy = RADIUS_WEBRTC_IP_HANDLING_POLICY
  }
  if (prefs.httpsFirstMode === 'disabled' && !managed(prefs.httpsOnlyModePref) && !managed(prefs.httpsFirstBalancedModePref)) {
    patch.httpsFirstMode = RADIUS_HTTPS_FIRST_MODE
  }
  if (Object.keys(patch).length === 0) return false
  return browserSession.setPrivacySecurityPrefs?.(patch) === true
}

// Secure DNS is opt-in: `preferences.secure_dns` in config.toml, absent = off.
// DNS-over-HTTPS can bypass a network's own resolver (corporate split DNS,
// parental filters), so Radius never turns it on by itself. The setting is
// app-wide; any session can carry it.
export function secureDnsModeFromPreferences(preferences: unknown): SecureDnsMode {
  const value = preferences && typeof preferences === 'object'
    ? (preferences as Record<string, unknown>).secure_dns
    : undefined
  return SECURE_DNS_MODES.includes(value as SecureDnsMode) ? value as SecureDnsMode : 'off'
}

export function applyConfiguredSecureDns(browserSession: PrivacySecuritySession, mode: SecureDnsMode): boolean {
  const prefs = browserSession.getPrivacySecurityPrefs?.()
  if (!prefs || prefs.secureDnsMode === undefined || prefs.secureDnsMode === mode || managed(prefs.secureDnsModePref)) return false
  return browserSession.setPrivacySecurityPrefs?.({ secureDnsMode: mode }) === true
}
