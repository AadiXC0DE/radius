import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

import { cloudAgentsBaseUrl } from '../../src/main/lib/cloud-agents/client.ts'
import { startupNativeAuthMode } from '../../src/main/features/nux/nux-returning-auth.ts'
import { shouldRecordChatTelemetry } from '../../src/main/lib/observability/chat-telemetry/config.ts'
import {
  RADIUS_BROWSER_SENTRY_DSN,
  shouldEnableRadiusBrowserSentry,
} from '../../src/shared/observability/sentry-config.ts'
import { createSentrySourceMapPlugin } from '../../build/radius-vite-sentry.ts'

test('Sentry DSN is empty by default and disabled for both dev and packaged builds', () => {
  assert.equal(RADIUS_BROWSER_SENTRY_DSN, '')
  assert.equal(shouldEnableRadiusBrowserSentry({ dsn: RADIUS_BROWSER_SENTRY_DSN, isPackaged: true }), false)
  assert.equal(shouldEnableRadiusBrowserSentry({ dsn: RADIUS_BROWSER_SENTRY_DSN, isPackaged: false, forceEnableInDev: true }), false)
  assert.equal(createSentrySourceMapPlugin('0.1.0'), null)
})

test('Cloud Agents defaults OFF even on packaged nightly builds unless explicitly enabled', () => {
  const emptyEnv: NodeJS.ProcessEnv = {}
  assert.equal(cloudAgentsBaseUrl(emptyEnv, { isPackaged: true, releaseChannel: 'nightly' }), null)
  assert.equal(cloudAgentsBaseUrl(emptyEnv, { isPackaged: true, releaseChannel: 'stable' }), null)
  assert.equal(cloudAgentsBaseUrl(emptyEnv, { isPackaged: false, releaseChannel: 'nightly' }), null)
  assert.equal(
    cloudAgentsBaseUrl({ RADIUS_CLOUD_AGENTS_ENABLED: '1' }, { isPackaged: false }),
    'https://cloud-agents.radiusbrowser.com',
  )
  assert.equal(
    cloudAgentsBaseUrl({ RADIUS_CLOUD_AGENTS_URL: 'https://custom.example.com/' }, { isPackaged: false }),
    'https://custom.example.com',
  )
})

test('NUX returning-auth never triggers reauth when WorkOS auth is disabled', async () => {
  const mode = await startupNativeAuthMode({
    skip: false,
    onboarding: false,
    session: async () => ({ authenticated: false, authDisabled: true }),
  })
  assert.equal(mode, null)
})

test('Dead NUX stamp backend and website stamp bundle are removed while card-opening frames stay', () => {
  assert.equal(existsSync(resolve('src/main/features/nux/nux-stamps.ts')), false)
  const builderYml = readFileSync(resolve('electron-builder.yml'), 'utf8')
  assert.doesNotMatch(builderYml, /website\/public\/stamps\/nux/)
  assert.equal(
    existsSync(resolve('../packages/brand/src/assets/ornaments/card-opening/frame_1.png')),
    true,
  )
})

test('Chat telemetry and content-data sharing default OFF', () => {
  assert.equal(shouldRecordChatTelemetry(false, {}), false)
  assert.equal(shouldRecordChatTelemetry(true, {}), false)

  const prefsSource = readFileSync(
    resolve('src/main/features/settings/settings-preferences-store.ts'),
    'utf8',
  )
  assert.match(prefsSource, /shareChatTelemetry:\s*false/)
  assert.match(prefsSource, /shareContentData:\s*false/)
})

test('AuthGate allows access when WorkOS auth is disabled in local/OSS mode', () => {
  const authGateSource = readFileSync(resolve('src/renderer/app/AuthGate.tsx'), 'utf8')
  assert.match(authGateSource, /if\s*\(\s*session\.authenticated\s*\|\|\s*session\.authDisabled\s*\)/)
})
