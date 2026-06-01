import test from 'node:test'
import assert from 'node:assert/strict'

import {
  captureTelemetryError,
  toSentryMetricAttributes,
  type SentryTelemetryClient,
} from '../../src/shared/observability/sentry-telemetry-adapter-core.ts'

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
      error: (message, attributes) => calls.logs.push({ message, attributes }),
    },
  }

  return { calls, client }
}

test('captureTelemetryError sends real Error objects to captureException for stack grouping', () => {
  const { calls, client } = createClient()
  const error = new Error('boom')

  captureTelemetryError(client, 'pi', 'pi_spawn_error', { cwd: '/tmp/project' }, error)

  assert.equal(calls.exceptions.length, 1)
  assert.equal(calls.messages.length, 0)
  assert.deepEqual(calls.exceptions[0], {
    error,
    context: {
      extra: { cwd: '/tmp/project' },
      tags: { component: 'pi', event: 'pi_spawn_error' },
    },
  })
})

test('captureTelemetryError falls back to a message for event-only telemetry', () => {
  const { calls, client } = createClient()

  captureTelemetryError(client, 'pi', 'pi_binary_not_found', { path: '/missing/bin' }, 'ENOENT')

  assert.equal(calls.exceptions.length, 0)
  assert.equal(calls.messages.length, 1)
  assert.deepEqual(calls.messages[0], {
    message: 'pi_binary_not_found',
    context: {
      extra: {
        path: '/missing/bin',
        error: 'ENOENT',
      },
      level: 'error',
      tags: { component: 'pi', event: 'pi_binary_not_found' },
    },
  })
  assert.equal(calls.breadcrumbs.length, 1)
  assert.equal(calls.logs.length, 1)
})

test('toSentryMetricAttributes keeps only primitive metric attributes', () => {
  assert.deepEqual(
    toSentryMetricAttributes({
      bool: true,
      count: 4,
      list: ['skip'],
      nil: null,
      nested: { skip: true },
      text: 'hello',
    }),
    {
      bool: true,
      count: 4,
      nil: null,
      text: 'hello',
    },
  )
})
