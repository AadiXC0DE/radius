import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RADIUS_WEBRTC_IP_HANDLING_POLICY,
  applyPrivacySecurityDefaults,
} from '../../src/main/features/content-blocking/privacy-security-defaults'

function fakeSession(prefs: { webrtcIpHandlingPolicy?: string; webrtcIpHandlingPolicyPref?: { controlState?: string; userModifiable?: boolean } }) {
  const patches: unknown[] = []
  let current = prefs
  return {
    patches,
    getPrivacySecurityPrefs: () => current,
    setPrivacySecurityPrefs: (patch: { webrtcIpHandlingPolicy: string }) => {
      patches.push(patch)
      current = { ...current, ...patch }
      return true
    },
  }
}

test('a session on the Chromium default gets the public-interface-only WebRTC policy, once', () => {
  const browserSession = fakeSession({ webrtcIpHandlingPolicy: 'default', webrtcIpHandlingPolicyPref: { controlState: 'user-controlled', userModifiable: true } })
  assert.equal(applyPrivacySecurityDefaults(browserSession), true)
  assert.equal(applyPrivacySecurityDefaults(browserSession), false)
  assert.deepEqual(browserSession.patches, [{ webrtcIpHandlingPolicy: RADIUS_WEBRTC_IP_HANDLING_POLICY }])
  assert.equal(RADIUS_WEBRTC_IP_HANDLING_POLICY, 'default_public_interface_only')
})

for (const [name, prefs] of [
  ['a stricter value already chosen', { webrtcIpHandlingPolicy: 'disable_non_proxied_udp' }],
  ['a looser value already chosen', { webrtcIpHandlingPolicy: 'default_public_and_private_interfaces' }],
  ['a policy-controlled pref', { webrtcIpHandlingPolicy: 'default', webrtcIpHandlingPolicyPref: { controlState: 'policy-controlled', userModifiable: false } }],
  ['an extension-controlled pref', { webrtcIpHandlingPolicy: 'default', webrtcIpHandlingPolicyPref: { controlState: 'extension-controlled', userModifiable: true } }],
] as const) {
  test(`the WebRTC default leaves ${name} alone`, () => {
    const browserSession = fakeSession(prefs)
    assert.equal(applyPrivacySecurityDefaults(browserSession), false)
    assert.deepEqual(browserSession.patches, [])
  })
}

test('an Electron build without the privacy prefs API is skipped', () => {
  assert.equal(applyPrivacySecurityDefaults({}), false)
  assert.equal(applyPrivacySecurityDefaults({ getPrivacySecurityPrefs: () => ({ webrtcIpHandlingPolicy: 'default' }) }), false)
})
