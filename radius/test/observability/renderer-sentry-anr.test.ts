import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const runtimePath = fileURLToPath(new URL('../../src/renderer/lib/observability/sentry-runtime.ts', import.meta.url))

// Background renderers are timer-throttled and @sentry/electron never re-arms its visibility pause,
// so the renderer ANR heartbeat flooded Sentry with false ApplicationNotResponding events (RADIUS-AA).
test('renderer Sentry runtime does not enable the renderer event-loop-block heartbeat', async () => {
  const source = await readFile(runtimePath, 'utf8')
  assert.doesNotMatch(source, /Sentry\.eventLoopBlockIntegration\(/)
})
