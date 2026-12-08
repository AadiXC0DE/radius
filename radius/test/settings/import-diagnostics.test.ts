import assert from 'node:assert/strict'
import test from 'node:test'
import { logSettingsImportStep, settingsImportFailureError, settingsImportStepData } from '../../src/shared/observability/browser-import-flow-telemetry'

test('step telemetry carries names, counts and durations, and nothing else', () => {
  const events: Array<{ method: string; event: string; data: object }> = []
  const breadcrumbs: object[] = []
  const client = {
    logger: {
      info: (event: string, data: object) => events.push({ method: 'info', event, data }),
      warn: (event: string, data: object) => events.push({ method: 'warn', event, data }),
      error: (event: string, data: object) => events.push({ method: 'error', event, data }),
    },
    addBreadcrumb: (crumb: object) => breadcrumbs.push(crumb),
    captureMessage: () => assert.fail('a step is a breadcrumb, not an issue'),
  }
  const attributes = { kind: 'tabs', step: 'spaces and tabs', sourceBrowser: 'chrome', outcome: 'partial' as const,
    elapsedMs: 1234.6, runs: 1, count: 40, skipped: 0, warningCount: 1, path: '/Users/someone/Library' }
  logSettingsImportStep(client as never, attributes)
  assert.deepEqual(events, [{ method: 'warn', event: 'browser_import.settings.step', data: {
    kind: 'tabs', step: 'spaces-and-tabs', sourceBrowser: 'chrome', outcome: 'partial', elapsedMs: 1235, runs: 1, count: 40, skipped: 0, warningCount: 1,
  } }])
  assert.equal(breadcrumbs.length, 1)
  assert.deepEqual(settingsImportStepData({ kind: 'browser', step: 'history', sourceBrowser: 'Dia/../x' }),
    { kind: 'browser', step: 'history', sourceBrowser: 'dia-x' })
})

test('a reported import failure never carries imported content or paths', () => {
  const secret = 'https://private.invalid/account?token=TOP_SECRET'
  let thrown: unknown
  try { JSON.parse(`[{"url":"${secret}","title":"Private page title"} trailing`) } catch (error) { thrown = error }
  const parse = settingsImportFailureError(thrown, ['/Users/someone'])
  assert.equal(parse.name, 'SyntaxError')
  assert.equal(parse.message, 'Imported data could not be parsed.')
  assert.doesNotMatch(`${parse.message}\n${parse.stack}`, /private\.invalid|TOP_SECRET|Private page/)
  assert.match(parse.stack!, /\n\s+at /, 'code locations are kept')

  const quoted = Object.assign(new Error(`Unexpected value "${secret}" in 'Private page title' at /Users/someone/Library/History, see ${secret}`), { code: 'ERR_SYNTHETIC' })
  const safe = settingsImportFailureError(quoted, ['/Users/someone'])
  assert.equal(safe.message, 'Unexpected value <text> in <text> at <path>/Library/History, see <url> [ERR_SYNTHETIC]')
  assert.doesNotMatch(`${safe.message}\n${safe.stack}`, /private\.invalid|TOP_SECRET|Private page|someone/)

  assert.equal(settingsImportFailureError(new Error('Truncated "Private page tit')).message, 'Truncated <text>')
  assert.equal(settingsImportFailureError(`ENOENT ${secret}`).message, 'ENOENT <url>')
  assert.equal(settingsImportFailureError(Object.assign(new Error('x'), { code: 'not a code: Private' })).message, 'x')
})
