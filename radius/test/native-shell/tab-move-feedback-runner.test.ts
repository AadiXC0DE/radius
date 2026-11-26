import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { hardLinkRuntimeTree } from '../../scripts/lib/tab-move-evidence-runtime-cache.mjs'
import { instrumentLocalSentryTransport, assertSilentFailureReceipt } from '../../scripts/lib/tab-move-evidence-sentry.mjs'
import { sanitizeSentryEvent } from '../../../packages/observability/src/index.ts'

const source = readFileSync(new URL('../../scripts/run-tab-move-feedback-full-app.mjs', import.meta.url), 'utf8')
const mainSource = source.slice(source.indexOf('  async function main('), source.indexOf('  let windowId, hostId, shellId'))
const rendererSource = source.match(/^ {2}const renderer = .+$/m)![0]
const setupCall = source.match(/^ {4}const opened = await (renderer\(.+\))$/m)![1]

// Exercise the runner's actual timeout plumbing without an app, display, files,
// or wall-clock waits. Only the inspector transport and clock are simulated.
function inspector(responseDelayMs: number) {
  const timers = new Map<number, { callback: () => void; delay: number }>()
  let timeoutMs = 0, closed = false, request = ''
  class Socket {
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    constructor() { queueMicrotask(() => this.onopen?.()) }
    close() { closed = true }
    send(value: string) {
      request = JSON.parse(value).params.expression
      queueMicrotask(() => {
        for (const timer of timers.values()) {
          if (timer.delay <= responseDelayMs) timer.callback()
        }
        if (!closed) this.onmessage?.({ data: JSON.stringify({ id: 1, result: { result: { value: true } } }) })
      })
    }
  }
  const api = runInNewContext(`${mainSource}\n${rendererSource};\n({ renderer, setup: () => ${setupCall} })`, {
    child: { pid: 123 }, windowId: 1, AbortSignal, WebSocket: Socket,
    fetch: async () => ({ json: async () => [{ webSocketDebuggerUrl: 'ws://test.invalid' }] }),
    setTimeout: (callback: () => void, delay: number) => {
      timeoutMs = delay
      timers.set(1, { callback, delay })
      return 1
    },
    clearTimeout: (id: number) => timers.delete(id),
  }) as { renderer: (expression: string) => Promise<boolean>; setup: () => Promise<boolean> }
  return { api, state: () => ({ timeoutMs, closed, request, timers: timers.size }) }
}

test('page setup can finish after 20 seconds within its 60-second page budget', async () => {
  const { api, state } = inspector(45000)
  assert.equal(await api.setup(), true)
  assert.match(state().request, /timeoutMs:60000/)
  assert.equal(state().timeoutMs, 75000)
  assert.equal(state().closed, true)
  assert.equal(state().timers, 0)
})

test('ordinary inspector calls retain the shorter bounded timeout', async () => {
  const { api, state } = inspector(21000)
  await assert.rejects(api.renderer('true'), /Inspector timeout/)
  assert.equal(state().timeoutMs, 20000)
  assert.equal(state().closed, true)
})

test('page setup still terminates if the inspector exceeds its extended budget', async () => {
  const { api, state } = inspector(76000)
  await assert.rejects(api.setup(), /Inspector timeout/)
  assert.equal(state().timeoutMs, 75000)
  assert.equal(state().closed, true)
})

test('non-scrolling command feedback uses the generic native inspector', () => {
  assert.doesNotMatch(source, /probe\('sample-layout', 'radius\.native-shell\.command-status'\)/)
  assert.equal(source.match(/probe\('inspect', 'radius\.native-shell\.command-status'\)/g)?.length, 5)
})

test('minimum-width proof resizes through native input and asserts the platform minimum', () => {
  assert.match(source, /probe\('resize-sidebar-minimum', ''\)/)
  assert.match(source, /macOSMajorVersion >= 26 \? 212 : 180/)
  assert.match(source, /assert.equal\(sidebar.width, minimumSidebarWidth \+ 6/)
  assert.match(source, /assert.equal\(feedback.width, minimumSidebarWidth - 16/)
  assert.doesNotMatch(source, /-radius\.native-sidebar\.presentation\.width/)
})

test('runtime cache is validated before a display lease and staged without binary copies', () => {
  const preflight = source.indexOf('const stagedRuntimes = validateEvidenceRuntimeCache')
  assert(preflight > 0 && preflight < source.indexOf('await mkdir(slot)'))
  assert.match(source, /hardLinkRuntimeTree\(runtime.installDirectory/)
  const helper = readFileSync(new URL('../../scripts/lib/tab-move-evidence-runtime-cache.mjs', import.meta.url), 'utf8')
  assert.match(helper, /resolveInstalledAgentRuntimeExecutable\(options\)/)
  assert.doesNotMatch(helper, /ensureAgentRuntimeExecutable|copyFile|cpSync/)
  assert.match(helper, /await link\(from, to\)/)
})

test('silent comparison freezes the reviewed banner baseline and never uses the original red banner', () => {
  assert.match(source, /0bf451a9a165ef9545b9e1d92d7e211b70be5001/)
  assert.match(source, /before-build\/renderer/)
  assert.doesNotMatch(source, /f488fb65b845fb48dc61c2f29c2366b564eadea0/)
})

test('the older linked fixture also expects no failure view, but is not full-product evidence', () => {
  const fixture = readFileSync(new URL('./fixtures/tab-move-feedback-runtime.cjs', import.meta.url), 'utf8')
  assert.doesNotMatch(fixture, /Tab couldn’t be moved|sample-layout', 'radius\.native-shell\.command-status/)
  assert.match(fixture, /assert.equal\(feedback, null/)
})

test('test-only Sentry initialization keeps the production gate and has no network sender', () => {
  const receipts: unknown[] = []
  const sdk = { init: (options: { transport: () => { send: (envelope: unknown) => unknown } }) => {
    options.transport().send(['receipt'])
  }, dedupeIntegration: () => ({ name: 'Dedupe' }) }
  const context = { window: { __s03SentryReceipts: receipts }, Sentry: sdk, reactInit: () => {}, sanitizeSentryEvent: (e: unknown) => e }
  const injected = instrumentLocalSentryTransport('let initialized=false, enabled=false; function initSentryRenderer(options = {}) { throw Error("production init must not run"); }')
  runInNewContext(`${injected}; initSentryRenderer(); if (!enabled) throw Error('gate disabled');`, context)
  assert.equal(context.window.__s03SentryReceipts.length, 1)
  assert.doesNotMatch(injected, /fetch\(|makeRendererTransport|ingest\.sentry/)
  assert.throws(() => instrumentLocalSentryTransport('unexpected build'), /Expected one/)
})

test('receipt validation rejects missing, duplicated, mismatched and private events', () => {
  const intent = { sourceRevision: 1, sourceNativeRevision: 2, sourceNativeLayoutRevision: 3 }
  const event = sanitizeSentryEvent({ fingerprint: ['radius-native-command-failure'], tags: { component: 'native-shell', action: 'reorder-tab', status: 'rejected' }, contexts: { nativeCommand: intent } })
  const receipts = [[{}, [[{ type: 'event' }, event]]]]
  assert.equal(assertSilentFailureReceipt(receipts, intent), event)
  assert.throws(() => assertSilentFailureReceipt([], intent))
  assert.throws(() => assertSilentFailureReceipt([...receipts, ...receipts], intent))
  assert.throws(() => assertSilentFailureReceipt(receipts, { ...intent, sourceRevision: 9 }))
  assert.throws(() => assertSilentFailureReceipt([[{}, [[{ type: 'event' }, { ...event, tags: { ...event.tags, unexpected: 'secret' } }]]]], intent))
  assert.throws(() => assertSilentFailureReceipt([[{}, [[{ type: 'event' }, { ...event, tags: { ...event.tags, 'diagnostics.original_bytes': 'invalid' } }]]]], intent))
  assert.throws(() => assertSilentFailureReceipt([[{}, [[{ type: 'event' }, { ...event, extra: { url: 'https://www.typescriptlang.org' } }]]]], intent))
})

test('staged binary bytes are shared but replacing the owned cache leaves its source intact', async () => {
  // Preserve this tiny fixture under the task output rather than cleaning caches.
  const output = fileURLToPath(new URL('../../../tmp/s03-cache-tests/', import.meta.url))
  await mkdir(output, { recursive: true })
  const run = await mkdtemp(join(output, 'hardlinks-'))
  const from = join(run, 'source'), to = join(run, 'owned')
  await mkdir(join(from, 'package'), { recursive: true })
  await writeFile(join(from, 'package/runtime'), 'pinned binary fixture')
  await hardLinkRuntimeTree(from, to)
  assert.equal((await stat(join(from, 'package/runtime'))).ino, (await stat(join(to, 'package/runtime'))).ino)
  await writeFile(join(run, 'replacement'), 'owned replacement')
  await rename(join(run, 'replacement'), join(to, 'package/runtime'))
  assert.equal(await readFile(join(from, 'package/runtime'), 'utf8'), 'pinned binary fixture')
  assert.equal(await readFile(join(to, 'package/runtime'), 'utf8'), 'owned replacement')
})
