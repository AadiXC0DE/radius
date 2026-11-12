import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RADIUS_HTTPS_FIRST_MODE,
  RADIUS_WEBRTC_IP_HANDLING_POLICY,
  applyConfiguredSecureDns,
  applyPrivacySecurityDefaults,
  secureDnsModeFromPreferences,
} from '../../src/main/features/content-blocking/privacy-security-defaults'

type Prefs = NonNullable<ReturnType<NonNullable<Parameters<typeof applyPrivacySecurityDefaults>[0]['getPrivacySecurityPrefs']>>>

function fakeSession(prefs: Prefs) {
  const patches: unknown[] = []
  let current = prefs
  return {
    patches,
    getPrivacySecurityPrefs: () => current,
    setPrivacySecurityPrefs: (patch: Record<string, string>) => {
      patches.push(patch)
      current = { ...current, ...patch }
      return true
    },
  }
}

const CHROMIUM_DEFAULTS: Prefs = { webrtcIpHandlingPolicy: 'default', httpsFirstMode: 'disabled', secureDnsMode: 'off' }

test('a session on Chromium defaults gets the WebRTC and HTTPS-First defaults in one patch, once', () => {
  const browserSession = fakeSession(CHROMIUM_DEFAULTS)
  assert.equal(applyPrivacySecurityDefaults(browserSession), true)
  assert.equal(applyPrivacySecurityDefaults(browserSession), false)
  assert.deepEqual(browserSession.patches, [{
    webrtcIpHandlingPolicy: RADIUS_WEBRTC_IP_HANDLING_POLICY,
    httpsFirstMode: RADIUS_HTTPS_FIRST_MODE,
  }])
  assert.equal(RADIUS_WEBRTC_IP_HANDLING_POLICY, 'default_public_interface_only')
  assert.equal(RADIUS_HTTPS_FIRST_MODE, 'balanced')
})

test('the defaults never turn Secure DNS on', () => {
  const browserSession = fakeSession(CHROMIUM_DEFAULTS)
  applyPrivacySecurityDefaults(browserSession)
  assert.equal(browserSession.getPrivacySecurityPrefs().secureDnsMode, 'off')
})

test('each default is independent: a changed or managed pref is left alone', () => {
  const strictHttps = fakeSession({ ...CHROMIUM_DEFAULTS, httpsFirstMode: 'full' })
  applyPrivacySecurityDefaults(strictHttps)
  assert.deepEqual(strictHttps.patches, [{ webrtcIpHandlingPolicy: RADIUS_WEBRTC_IP_HANDLING_POLICY }])

  const chosenWebrtc = fakeSession({ ...CHROMIUM_DEFAULTS, webrtcIpHandlingPolicy: 'disable_non_proxied_udp' })
  applyPrivacySecurityDefaults(chosenWebrtc)
  assert.deepEqual(chosenWebrtc.patches, [{ httpsFirstMode: RADIUS_HTTPS_FIRST_MODE }])

  const managed = fakeSession({
    ...CHROMIUM_DEFAULTS,
    webrtcIpHandlingPolicyPref: { controlState: 'policy-controlled', userModifiable: false },
    httpsFirstBalancedModePref: { controlState: 'extension-controlled', userModifiable: true },
  })
  assert.equal(applyPrivacySecurityDefaults(managed), false)
  assert.deepEqual(managed.patches, [])
})

test('an Electron build without the privacy prefs API is skipped', () => {
  assert.equal(applyPrivacySecurityDefaults({}), false)
  assert.equal(applyPrivacySecurityDefaults({ getPrivacySecurityPrefs: () => CHROMIUM_DEFAULTS }), false)
  assert.equal(applyConfiguredSecureDns({}, 'automatic'), false)
})

test('Secure DNS follows config.toml and defaults to off', () => {
  assert.equal(secureDnsModeFromPreferences(undefined), 'off')
  assert.equal(secureDnsModeFromPreferences({}), 'off')
  assert.equal(secureDnsModeFromPreferences({ secure_dns: 'automatic' }), 'automatic')
  assert.equal(secureDnsModeFromPreferences({ secure_dns: 'secure' }), 'secure')
  assert.equal(secureDnsModeFromPreferences({ secure_dns: 'always' }), 'off')

  const browserSession = fakeSession(CHROMIUM_DEFAULTS)
  assert.equal(applyConfiguredSecureDns(browserSession, 'off'), false)
  assert.equal(applyConfiguredSecureDns(browserSession, 'automatic'), true)
  assert.equal(applyConfiguredSecureDns(browserSession, 'automatic'), false)
  // Removing the key turns it back off.
  assert.equal(applyConfiguredSecureDns(browserSession, secureDnsModeFromPreferences({})), true)
  assert.deepEqual(browserSession.patches, [{ secureDnsMode: 'automatic' }, { secureDnsMode: 'off' }])

  const managed = fakeSession({ ...CHROMIUM_DEFAULTS, secureDnsModePref: { controlState: 'policy-controlled', userModifiable: false } })
  assert.equal(applyConfiguredSecureDns(managed, 'secure'), false)
})
