import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildSolBrowserSentryRelease,
  buildSolBrowserSentryTags,
  getSolBrowserSentryEnvironment,
  readSolBrowserSentryDsn,
  shouldEnableSolBrowserSentry,
  SOL_BROWSER_SENTRY_DSN,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN_ONLY,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER_ONLY,
  SOL_BROWSER_SENTRY_IGNORE_ERRORS_SHARED,
  SOL_BROWSER_SENTRY_PROJECT,
} from '../../src/shared/observability/sentry-config.ts'

test('buildSolBrowserSentryRelease uses the Radius Browser release namespace', () => {
  assert.equal(buildSolBrowserSentryRelease('1.2.3'), 'solbrowser@1.2.3')
  assert.equal(buildSolBrowserSentryRelease(' 1.2.3-beta.4 '), 'solbrowser@1.2.3-beta.4')
  assert.equal(buildSolBrowserSentryRelease(''), 'solbrowser@0.0.0')
})

test('getSolBrowserSentryEnvironment prefers build metadata and falls back by package mode', () => {
  assert.equal(getSolBrowserSentryEnvironment({ releaseChannel: 'nightly' }, true), 'nightly')
  assert.equal(getSolBrowserSentryEnvironment({ releaseChannel: ' stable ' }, true), 'stable')
  assert.equal(getSolBrowserSentryEnvironment({}, true), 'production')
  assert.equal(getSolBrowserSentryEnvironment({}, false), 'local')
})

test('buildSolBrowserSentryTags emits stable string tags', () => {
  assert.deepEqual(
    buildSolBrowserSentryTags({
      releaseLane: 'production',
      releaseChannel: 'stable',
      updateChecksEnabled: true,
    }),
    {
      appId: 'solbrowser',
      releaseLane: 'production',
      releaseChannel: 'stable',
      updateChecksEnabled: 'true',
    },
  )
})

test('shouldEnableSolBrowserSentry requires a dsn and keeps local dev disabled by default', () => {
  assert.equal(shouldEnableSolBrowserSentry({ dsn: '', isPackaged: true }), false)
  assert.equal(shouldEnableSolBrowserSentry({ dsn: 'https://public@sentry.example/1', isPackaged: true }), true)
  assert.equal(shouldEnableSolBrowserSentry({ dsn: 'https://public@sentry.example/1', isPackaged: false }), false)
  assert.equal(
    shouldEnableSolBrowserSentry({
      dsn: 'https://public@sentry.example/1',
      forceEnableInDev: true,
      isPackaged: false,
    }),
    true,
  )
})

test('readSolBrowserSentryDsn prefers the Radius-specific dsn over the generic fallback', () => {
  assert.equal(readSolBrowserSentryDsn(' https://sol@sentry.example/1 ', 'https://generic@sentry.example/2'), 'https://sol@sentry.example/1')
  assert.equal(readSolBrowserSentryDsn('', ' https://generic@sentry.example/2 '), 'https://generic@sentry.example/2')
  assert.equal(readSolBrowserSentryDsn(undefined, undefined), '')
})

test('Radius Browser Sentry constants target the provisioned Sentry project', () => {
  assert.equal(SOL_BROWSER_SENTRY_PROJECT, 'sol')
  assert.equal(
    SOL_BROWSER_SENTRY_DSN,
    '',
  )
})

test('ignore-error lists are split by process and disjoint between the process-only halves', () => {
  assert.ok(SOL_BROWSER_SENTRY_IGNORE_ERRORS_SHARED.length > 0, 'shared list must not be empty')
  assert.ok(SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN_ONLY.length > 0, 'main-only list must not be empty')
  assert.ok(SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER_ONLY.length > 0, 'renderer-only list must not be empty')

  const mainOnly = new Set(SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN_ONLY.map(String))
  for (const pattern of SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER_ONLY) {
    assert.ok(
      !mainOnly.has(String(pattern)),
      `pattern ${String(pattern)} appears in both MAIN_ONLY and RENDERER_ONLY; move it to SHARED instead`,
    )
  }

  assert.equal(
    SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN.length,
    SOL_BROWSER_SENTRY_IGNORE_ERRORS_SHARED.length + SOL_BROWSER_SENTRY_IGNORE_ERRORS_MAIN_ONLY.length,
    'MAIN must concatenate SHARED + MAIN_ONLY',
  )
  assert.equal(
    SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER.length,
    SOL_BROWSER_SENTRY_IGNORE_ERRORS_SHARED.length + SOL_BROWSER_SENTRY_IGNORE_ERRORS_RENDERER_ONLY.length,
    'RENDERER must concatenate SHARED + RENDERER_ONLY',
  )
})
