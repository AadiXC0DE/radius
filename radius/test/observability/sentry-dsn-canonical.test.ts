import test from 'node:test'
import assert from 'node:assert/strict'

import {
  RADIUS_BROWSER_SENTRY_DSN as SHARED_DSN,
  RADIUS_BROWSER_SENTRY_PROJECT as SHARED_PROJECT,
} from '../../src/shared/observability/sentry-config.ts'
import { createRequire } from 'node:module'

// The build module pulls in Release Kit's CommonJS SDK; load it the way
// sentry-build-plugin.test.ts does rather than through native ESM.
const {
  RADIUS_BROWSER_SENTRY_DSN: BUILD_DSN,
  RADIUS_BROWSER_SENTRY_PROJECT: BUILD_PROJECT,
  buildMainSentryDefines,
} = createRequire(import.meta.url)('../../build/radius-vite-sentry.ts') as typeof import('../../build/radius-vite-sentry.ts')

test('sentry DSN is single-sourced: build module re-exports the shared constant', () => {
  assert.equal(BUILD_DSN, SHARED_DSN, 'build/radius-vite-sentry.ts and src/shared/observability/sentry-config.ts must agree on RADIUS_BROWSER_SENTRY_DSN')
})

test('sentry project slug is single-sourced: build module re-exports the shared constant', () => {
  assert.equal(BUILD_PROJECT, SHARED_PROJECT, 'build/radius-vite-sentry.ts and src/shared/observability/sentry-config.ts must agree on RADIUS_BROWSER_SENTRY_PROJECT')
})

test('the main build leaves the Sentry dev switch to launch time', () => {
  // Inlining it froze the switch to the build shell's value, so an unpackaged
  // bundle (the eval fleet) could not turn Sentry on per run.
  assert.equal('process.env.RADIUS_BROWSER_SENTRY_ENABLE_DEV' in buildMainSentryDefines(), false)
})
