import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import test from 'node:test'

import { electronBinarySkipReason } from '../helpers/electron-binary.ts'

const require = createRequire(import.meta.url)

test('the pinned Electron runtime emits CPU samples only for the diagnostic account', {
  skip: electronBinarySkipReason(),
}, (t) => {
  const script = String.raw`
    const assert = require('node:assert/strict')
    require('tsx/cjs')
    const fs = require('node:fs')
    const { createRequire } = require('node:module')
    const sdkRequire = createRequire(fs.realpathSync(require.resolve('@sentry/electron/main')))
    const Sentry = sdkRequire('@sentry/node')
    let nodeProfilingIntegration
    try {
      ({ nodeProfilingIntegration } = require('@sentry/profiling-node'))
    } catch (error) {
      // The CPU profiler addon is built for Electron by scripts/rebuild-native-addons.cjs.
      if (!/binary could not be found|sentry_cpu_profiler/.test(String(error && error.message))) throw error
      console.log('SKIP: @sentry/profiling-node addon is not built for this Electron runtime')
      process.exit(0)
    }
    const { isFullSentryDiagnosticsUser, sentryDiagnosticTraceSampleRate } = require('./src/shared/observability/sentry-diagnostics.ts')
    const envelopes = []
    let user = null
    Sentry.init({
      dsn: 'https://public@sentry.invalid/1',
      defaultIntegrations: false,
      integrations: [nodeProfilingIntegration()],
      tracesSampler: ({ inheritOrSampleWith }) => sentryDiagnosticTraceSampleRate(isFullSentryDiagnosticsUser(user), 1, inheritOrSampleWith),
      profilesSampler: () => isFullSentryDiagnosticsUser(user) ? 1 : 0,
      transport: () => ({
        send: async envelope => { envelopes.push(envelope); return { statusCode: 200 } },
        flush: async () => true,
      }),
    })
    async function exercise(name) {
      await Sentry.startSpan({ name, op: 'diagnostic.test' }, async () => {
        const end = performance.now() + 120
        let total = 0
        while (performance.now() < end) total += Math.sqrt(Math.random())
        assert.ok(total > 0)
        await new Promise(resolve => setTimeout(resolve, 30))
      })
      await Sentry.flush(5000)
    }
    ;(async () => {
      await exercise('ordinary-account')
      user = { id: 'user_01TESTDIAGNOSTIC0000000000' }
      await exercise('diagnostic-account')
      user = null
      await exercise('signed-out')
      await Sentry.close(5000)
      const items = envelopes.flatMap(envelope => envelope[1])
      const profiles = items.filter(item => item[0].type === 'profile').map(item => item[1])
      assert.equal(profiles.length, 1)
      assert.ok(profiles[0].profile.samples.length > 1)
      assert.equal(profiles[0].transaction.name, 'diagnostic-account')
      assert.equal(items.filter(item => item[0].type === 'transaction').length, 3)
      console.log(JSON.stringify({ electron: process.versions.electron, profiles: profiles.length, samples: profiles[0].profile.samples.length }))
    })().catch(error => { console.error(error); process.exitCode = 1 })
  `
  const result = spawnSync(require('electron') as string, ['-e', script], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      RADIUS_SENTRY_FULL_DIAGNOSTICS_USER_IDS: 'user_01TESTDIAGNOSTIC0000000000',
    },
    encoding: 'utf8',
    timeout: 30_000,
  })
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const skipped = /^SKIP: (.*)$/m.exec(result.stdout)
  if (skipped) {
    t.skip(skipped[1])
    return
  }
  assert.match(result.stdout, /"profiles":1/)
  t.diagnostic(result.stdout.trim())
})
