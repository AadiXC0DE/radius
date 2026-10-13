import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

class Contents extends EventEmitter {
  destroyed = false
  constructor(readonly id: number) { super() }
  isDestroyed() { return this.destroyed }
  destroy() { this.destroyed = true; this.emit('destroyed') }
}

function setup() {
  const app = new EventEmitter()
  const discovered: Contents[] = []
  const source = readFileSync(new URL('../../src/main/features/browser-harness/session/web-contents-tracker.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  // Inspect actual retained entries, not just the public list (which used to
  // hide destroyed tombstones while retaining all their WebContents).
  const api = vm.runInNewContext(`${code}\n({ ...exports, retained: trackedWebContents })`, {
    exports: {},
    require: (name: string) => {
      assert.equal(name, 'electron')
      return { app, webContents: { getAllWebContents: () => discovered } }
    },
  }) as {
    retained: Map<number, Contents>
    getAllTrackedWebContents(): Contents[]
    findLiveWebContentsById(id: number): Contents | null
  }
  api.getAllTrackedWebContents()
  return { app, discovered, api }
}

test('10,000 closed pages are removed from the lifecycle tracker, not retained as tombstones', () => {
  const { app, api } = setup()
  for (let i = 0; i < 10_000; i++) {
    const wc = new Contents(i)
    app.emit('web-contents-created', {}, wc)
    assert.equal(api.findLiveWebContentsById(i), wc)
    wc.destroy()
    assert.equal(api.retained.size, 0)
    assert.equal(api.findLiveWebContentsById(i), null)
  }
  assert.equal(app.listenerCount('web-contents-created'), 1)
})

test('tracker deduplicates discovered guests and keeps other live pages on close', () => {
  const { app, discovered, api } = setup()
  const first = new Contents(1)
  const second = new Contents(2)
  app.emit('web-contents-created', {}, first)
  app.emit('web-contents-created', {}, second)
  discovered.push(first)
  assert.deepEqual(Array.from(api.getAllTrackedWebContents()), [first, second])
  discovered.length = 0
  first.destroy()
  assert.deepEqual(Array.from(api.getAllTrackedWebContents()), [second])
  assert.equal(api.retained.size, 1)
  second.destroy()
  assert.equal(api.retained.size, 0)
})
