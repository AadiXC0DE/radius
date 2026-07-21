import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const repoRoot = resolve(import.meta.dirname, '..', '..')
const warmupSource = readFileSync(
  resolve(repoRoot, 'src/main/features/sol-core-surfaces/chat-surface-code-cache-warmup.ts'),
  'utf8',
)
const mainSource = readFileSync(resolve(repoRoot, 'src/main/index.ts'), 'utf8')

test('chat surface warm-up produces the V8 code cache on a single hidden load', () => {
  // bypassHeatCheck maps to blink's kCodeWithoutHeatCheck: the full code
  // cache is produced on the first load instead of Chromium's default
  // two-load (timestamp, then produce) heuristic.
  assert.match(warmupSource, /v8CacheOptions: 'bypassHeatCheck'/)
  // Parity with tab contentviews: V8 rejects code-cache blobs whose producing
  // process ran with different V8 flags, and sandboxed vs node-enabled
  // renderers differ in flags.
  assert.match(warmupSource, /sandbox: true/)
  assert.match(warmupSource, /enableBlinkFeatures: 'WebBluetooth,AIPromptAPI'/)
})

test('chat surface warm-up never participates in window accounting', () => {
  // sol quits on window-all-closed and recreates windows from the activate
  // handler via BrowserWindow.getAllWindows(); the warm-up must therefore be
  // a detached WebContentsView, never a hidden BrowserWindow.
  assert.match(warmupSource, /new WebContentsView\(/)
  assert.doesNotMatch(warmupSource, /new BrowserWindow\(/)
})

test('chat surface warm-up is gated and torn down', () => {
  // One-shot per persistent partition, opt-out via env, and both a settle
  // timer and a hard-deadline teardown so the hidden view can never leak.
  assert.match(warmupSource, /SOL_DISABLE_CHAT_SURFACE_WARMUP/)
  assert.match(warmupSource, /partition\.startsWith\('persist:'\)/)
  assert.match(warmupSource, /warmedPartitions\.has\(profile\.partition\)/)
  assert.match(warmupSource, /WARMUP_MAX_LIFETIME_MS/)
  assert.match(warmupSource, /render-process-gone/)
  // Pending warm-up timers must never keep a quitting app alive.
  assert.match(warmupSource, /\.unref\(\)/)
})

test('chat surface warm-up waits for the sol-core extension before loading', () => {
  const loadExtensionIndex = warmupSource.indexOf('await loadExtension(profile)')
  const loadUrlIndex = warmupSource.indexOf('loadURL(chatUrl)')
  assert.ok(loadExtensionIndex > 0, 'warm-up must load the sol-core extension')
  assert.ok(loadUrlIndex > loadExtensionIndex, 'extension load must precede the chat page load')
})

test('managed window registration schedules the warm-up for its profile', () => {
  assert.match(mainSource, /scheduleChatSurfaceCodeCacheWarmup\(profileRegistry\.getProfile\(profileId\)\)/)
})
