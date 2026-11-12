type PrefControl = { controlState?: string; userModifiable?: boolean }
type PrivacySecuritySession = {
  getPrivacySecurityPrefs?: () => { webrtcIpHandlingPolicy?: string; webrtcIpHandlingPolicyPref?: PrefControl }
  setPrivacySecurityPrefs?: (patch: { webrtcIpHandlingPolicy: string }) => boolean
}

// Chromium's default lets a page's WebRTC code enumerate every network
// interface, so a site learns the machine's local addresses without asking.
// This policy limits WebRTC to the interface the default route uses, as
// Chromium's own "default public interface only" setting does. Calls and
// screen sharing keep working. It is a privacy default, not a way to hide from
// anti-fraud scripts: nothing is blocked or spoofed.
export const RADIUS_WEBRTC_IP_HANDLING_POLICY = 'default_public_interface_only'

// Sets the WebRTC policy on a session that is still on Chromium's default.
// A value chosen by the user, an extension or enterprise policy is left alone,
// and Electron builds without the privacy prefs API are skipped.
export function applyPrivacySecurityDefaults(browserSession: PrivacySecuritySession): boolean {
  const prefs = browserSession.getPrivacySecurityPrefs?.()
  if (!prefs || prefs.webrtcIpHandlingPolicy !== 'default') return false
  const control = prefs.webrtcIpHandlingPolicyPref
  if (control?.userModifiable === false) return false
  if (control?.controlState === 'policy-controlled' || control?.controlState === 'extension-controlled') return false
  return browserSession.setPrivacySecurityPrefs?.({ webrtcIpHandlingPolicy: RADIUS_WEBRTC_IP_HANDLING_POLICY }) === true
}
