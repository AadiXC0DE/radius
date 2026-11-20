import assert from 'node:assert/strict'
import test from 'node:test'
import { logSettingsImportStep, settingsImportStepData } from '../../src/shared/observability/browser-import-flow-telemetry'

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
