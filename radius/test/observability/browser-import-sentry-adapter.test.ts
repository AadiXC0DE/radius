import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  buildBrowserImportTelemetryAttributes,
  logBrowserImportFailure,
  logBrowserImportStage,
  redactBrowserImportError,
  type BrowserImportTelemetryStage,
} from '../../src/shared/observability/browser-import-sentry-adapter-core.ts'
import type { BrowserImportSource } from '../../src/shared/profiles/types.ts'
import type { SentryTelemetryClient } from '../../src/shared/observability/sentry-telemetry-adapter-core.ts'

function createClient() {
  const calls = {
    breadcrumbs: [] as unknown[],
    exceptions: [] as unknown[],
    logs: [] as unknown[],
    messages: [] as unknown[],
  }
  const client: SentryTelemetryClient = {
    addBreadcrumb: (breadcrumb) => calls.breadcrumbs.push(breadcrumb),
    captureException: (error, context) => calls.exceptions.push({ error, context }),
    captureMessage: (message, context) => calls.messages.push({ message, context }),
    logger: {
      info: (message, attributes) => calls.logs.push({ level: 'info', message, attributes }),
      error: (message, attributes) => calls.logs.push({ level: 'error', message, attributes }),
    },
  }

  return { calls, client }
}

const IMPORT_SOURCES: BrowserImportSource[] = ['arc', 'dia', 'chrome', 'brave', 'safari', 'firefox']
const COMMON_STAGES: BrowserImportTelemetryStage[] = [
  'profile-create',
  'startup-tabs',
  'profile-built-ins',
  'profile-persist',
  'complete',
]

describe('browser import Sentry telemetry', () => {
  test('builds sorted privacy-safe attributes without source paths', () => {
    const attributes = buildBrowserImportTelemetryAttributes(
      'chrome',
      { passwords: true, history: false, bookmarks: true, cookies: true },
      { warningCount: 2 },
    )

    assert.deepEqual(attributes, {
      sourceBrowser: 'chrome',
      requestedSurfaces: 'bookmarks,cookies,passwords',
      warningCount: 2,
    })
    assert.equal('sourceProfilePath' in attributes, false)
    assert.equal('sourceUserDataPath' in attributes, false)
  })

  test('uses none when no import surfaces are requested', () => {
    assert.deepEqual(buildBrowserImportTelemetryAttributes('firefox', {}), {
      sourceBrowser: 'firefox',
      requestedSurfaces: 'none',
    })
  })

  test('emits source-specific logs and breadcrumbs for every common lifecycle stage', () => {
    const { calls, client } = createClient()
    const attributes = { requestedSurfaces: 'bookmarks,history,passwords' }

    for (const sourceBrowser of IMPORT_SOURCES) {
      for (const stage of COMMON_STAGES) {
        logBrowserImportStage(client, sourceBrowser, stage, attributes)
      }
    }

    const expectedEvents = IMPORT_SOURCES.flatMap((sourceBrowser) =>
      COMMON_STAGES.map((stage) => `browser_import.${sourceBrowser}.${stage}`))
    assert.deepEqual(
      calls.logs,
      expectedEvents.map((message) => ({ level: 'info', message, attributes })),
    )
    assert.deepEqual(
      calls.breadcrumbs,
      expectedEvents.map((message) => ({
        category: 'browser-import',
        data: attributes,
        level: 'info',
        message,
      })),
    )
  })

  test('preserves Error objects for source-and-stage-specific exception grouping', () => {
    const { calls, client } = createClient()
    const error = new Error('native profile import failed')
    const attributes = { sourceBrowser: 'chrome', requestedSurfaces: 'history' }

    logBrowserImportFailure(client, 'chrome', 'profile-create', error, attributes)

    assert.deepEqual(calls.logs, [{
      level: 'error',
      message: 'browser_import.chrome.profile-create.failed',
      attributes,
    }])
    assert.deepEqual(calls.exceptions, [{
      error,
      context: {
        extra: attributes,
        tags: {
          component: 'browser-import',
          event: 'browser_import.chrome.profile-create.failed',
        },
      },
    }])
    assert.deepEqual(calls.messages, [])
  })

  test('redacts sensitive source paths from exception messages and stacks', () => {
    const archivePath = '/Users/alice/Downloads/Safari Export.zip'
    const error = new Error(`Safari export archive was not found at ${archivePath}.`)
    error.stack = `Error: Safari export archive was not found at ${archivePath}.\n    at ${archivePath}:1:1`

    const redacted = redactBrowserImportError(error, [archivePath])

    assert.ok(redacted instanceof Error)
    assert.equal(redacted.name, 'Error')
    assert.doesNotMatch(redacted.message, /Users\/alice/)
    assert.doesNotMatch(redacted.stack ?? '', /Users\/alice/)
    assert.match(redacted.message, /\[redacted browser import path\]/)
  })

  test('sends only the redacted Error to Sentry', () => {
    const { calls, client } = createClient()
    const archivePath = '/Users/alice/Downloads/Safari Export.zip'
    const error = new Error(`Could not read ${archivePath}`)

    logBrowserImportFailure(
      client,
      'safari',
      'archive-read',
      error,
      { sourceBrowser: 'safari', requestedSurfaces: 'bookmarks' },
      [archivePath],
    )

    const captured = calls.exceptions[0] as { error: Error }
    assert.notEqual(captured.error, error)
    assert.doesNotMatch(captured.error.message, /Users\/alice/)
    assert.match(captured.error.message, /\[redacted browser import path\]/)
  })

  test('falls back to a Sentry message when a failure is not an Error object', () => {
    const { calls, client } = createClient()
    const attributes = { sourceBrowser: 'brave', requestedSurfaces: 'extensions' }

    logBrowserImportFailure(client, 'brave', 'extensions-import', 'native process exited', attributes)

    assert.deepEqual(calls.exceptions, [])
    assert.deepEqual(calls.messages, [{
      message: 'browser_import.brave.extensions-import.failed',
      context: {
        extra: { ...attributes, error: 'native process exited' },
        level: 'error',
        tags: {
          component: 'browser-import',
          event: 'browser_import.brave.extensions-import.failed',
        },
      },
    }])
  })

  test('tolerates unavailable optional Sentry logging methods', () => {
    assert.doesNotThrow(() => {
      logBrowserImportStage({}, 'dia', 'startup-tabs', {})
      logBrowserImportFailure({}, 'dia', 'startup-tabs', new Error('boom'), {})
    })
  })

  test('wires shared lifecycle telemetry and Safari-specific checkpoints', () => {
    const importDir = join(import.meta.dirname, '../../src/main/features/profiles/import')
    const orchestrator = readFileSync(join(importDir, 'browser-import-orchestrator.ts'), 'utf8')
    const safariArchive = readFileSync(join(importDir, 'safari-archive-import.ts'), 'utf8')

    assert.match(orchestrator, /captureBrowserImportStage\(input\.sourceBrowser, importStage, options\)/)
    assert.match(orchestrator, /captureBrowserImportFailure\(input\.sourceBrowser, importStage, options, error/)
    assert.match(orchestrator, /captureBrowserImportStage\(input\.sourceBrowser, 'complete', options/)
    for (const stage of ['archive-read', 'bookmarks-import', 'history-import', 'passwords-import']) {
      assert.match(safariArchive, new RegExp(`['"]${stage}['"]`))
    }
  })
})
