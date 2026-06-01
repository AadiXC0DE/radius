import test from 'node:test'
import assert from 'node:assert/strict'

import {
  SOL_BROWSER_SENTRY_DSN as SHARED_DSN,
  SOL_BROWSER_SENTRY_PROJECT as SHARED_PROJECT,
} from '../../src/shared/observability/sentry-config.ts'
import {
  SOL_BROWSER_SENTRY_DSN as BUILD_DSN,
  SOL_BROWSER_SENTRY_PROJECT as BUILD_PROJECT,
} from '../../build/sol-vite-sentry.ts'

test('sentry DSN is single-sourced: build module re-exports the shared constant', () => {
  assert.equal(BUILD_DSN, SHARED_DSN, 'build/sol-vite-sentry.ts and src/shared/observability/sentry-config.ts must agree on SOL_BROWSER_SENTRY_DSN')
})

test('sentry project slug is single-sourced: build module re-exports the shared constant', () => {
  assert.equal(BUILD_PROJECT, SHARED_PROJECT, 'build/sol-vite-sentry.ts and src/shared/observability/sentry-config.ts must agree on SOL_BROWSER_SENTRY_PROJECT')
})
