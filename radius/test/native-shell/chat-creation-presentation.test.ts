import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import * as seeds from '../../src/shared/chat/chat-creation-seed'

const source = readFileSync(new URL('../../src/main/features/native-shell/chat-creation-presentation.ts', import.meta.url), 'utf8')
const executable = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
const seed: seeds.ChatCreationSeed = { version: 1, generation: 'birth-1', project: null, branch: null, defaultBrowserPrompt: 'dismissed' }
function setup() {
  const timers = new Set<() => void>(), warnings: unknown[] = [], metrics: unknown[] = []
  let finish!: (value: boolean) => void
  let destroyed = false
  let calls = 0
  const contents = Object.assign(new EventEmitter(), {
    id: 7, isDestroyed: () => destroyed,
    executeJavaScript: (code: string) => { calls++; assert.ok(code.includes('birth-1')); return new Promise<boolean>(resolve => { finish = resolve }) },
  })
  const exports = {} as typeof import('../../src/main/features/native-shell/chat-creation-presentation')
  vm.runInNewContext(executable, {
    exports, console, process: { env: {} },
    setTimeout: (callback: () => void) => { timers.add(callback); return callback },
    clearTimeout: (callback: () => void) => timers.delete(callback),
    require: (name: string) => name === '@shared/chat/chat-creation-seed' ? seeds : {
      withSentryMain: (callback: (sentry: unknown) => void) => callback({
        captureMessage: (...args: unknown[]) => warnings.push(args), metrics: { distribution: (...args: unknown[]) => metrics.push(args) },
      }),
    },
  })
  return { warnings, metrics, timers, contents, calls: () => calls,
    ready: () => finish(true), destroy: () => { destroyed = true; contents.emit('destroyed') },
    prepare: (birth: seeds.ChatCreationSeed | null = seed) => exports.prepareChatCreationDocument(contents as unknown as Electron.WebContents, birth) }
}

test('deduplicates birth preparation and keeps waiting after boot strips its URL', async () => {
  const h = setup(), promise = h.prepare()
  assert.equal(h.prepare(null), promise); assert.equal(h.prepare(), promise); assert.equal(h.calls(), 1)
  h.ready(); await promise
  assert.equal(h.prepare(null), null); assert.equal(h.prepare(), null)
  assert.equal(h.timers.size, 0); assert.equal(h.warnings.length, 0)
  assert.equal(h.contents.listenerCount('did-start-navigation'), 0)
})

test('timeout releases once, reports bounded monitoring, and ignores late ready', async () => {
  const h = setup(), promise = h.prepare()
  for (const timer of h.timers) timer()
  await promise; h.ready(); await Promise.resolve()
  assert.equal(h.warnings.length, 1); assert.equal(h.metrics.length, 1); assert.equal(h.prepare(), null)
  assert.ok(!JSON.stringify(h.warnings).includes(seed.generation))
})

test('closure and replacement navigation cancel without failure alerts', async () => {
  for (const action of ['close', 'navigate']) {
    const h = setup(), promise = h.prepare()
    if (action === 'close') h.destroy()
    else h.contents.emit('did-start-navigation', {}, 'https://example.test/', false, true)
    await promise
    assert.equal(h.timers.size, 0); assert.equal(h.warnings.length, 0)
  }
})

test('same-document seed stripping does not cancel the birth hold', async () => {
  const h = setup(), promise = h.prepare()
  h.contents.emit('did-start-navigation', {}, 'radius://chat/', true, true)
  assert.equal(h.prepare(null), promise); assert.equal(h.metrics.length, 0)
  h.ready(); await promise
})
