import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { createFocusDebugRecorder } from '@renderer/features/navigation/lib/focus-debug-log'
import { createFocusDebugWriter } from '@main/lib/focus-debug-log'
import { PageFocusController } from '@renderer/internal-pages/shared/page-focus'
import { FOCUS_DEBUG_MAX_EVENTS, FOCUS_DEBUG_RUN_ID, type FocusDebugEvent } from '@shared/debug-log/focus-debug'
import type { BrowserShellDebugLogPayload } from '@shared/debug-log/contracts'

test('focus traces timestamp events at capture and batch without synchronous transport', () => {
  let now = 100
  const tasks: Array<() => void> = []
  const sent: BrowserShellDebugLogPayload[] = []
  const trace = createFocusDebugRecorder({
    sourceId: 'host', now: () => now++, schedule: (task) => { tasks.push(task) },
    send: async (payload) => { sent.push(payload); return true },
  })
  trace.record('intent.request', { requestId: 1 })
  trace.record('guest.native-focus-after', { requestId: 1 })
  assert.equal(sent.length, 0)
  assert.equal(tasks.length, 1)
  tasks.shift()!()
  const events = sent[0].data.events as FocusDebugEvent[]
  assert.deepEqual(events.map(({ atMs, sequence }) => ({ atMs, sequence })), [{ atMs: 100, sequence: 1 }, { atMs: 101, sequence: 2 }])
  assert.equal(sent[0].runId, FOCUS_DEBUG_RUN_ID)
})

test('pre-bridge focus traces are bounded and report overflow when transport becomes ready', () => {
  let available = false
  const sent: BrowserShellDebugLogPayload[] = []
  const trace = createFocusDebugRecorder({
    sourceId: 'guest', now: () => 1, schedule() {},
    send: (payload) => {
      if (!available) return null
      sent.push(payload)
      return Promise.resolve(true)
    },
  })
  for (let index = 0; index < FOCUS_DEBUG_MAX_EVENTS + 8; index += 1) trace.record('composer.bind')
  trace.flush()
  assert.equal(sent.length, 0)
  available = true
  trace.flush()
  assert.equal((sent[0].data.events as FocusDebugEvent[]).length, FOCUS_DEBUG_MAX_EVENTS)
  assert.equal(sent[0].data.dropped, 8)
})

test('failed diagnostic transport never throws or changes focus execution', async () => {
  let fail = true
  const sent: BrowserShellDebugLogPayload[] = []
  const trace = createFocusDebugRecorder({
    sourceId: 'guest', now: () => 1, schedule() {},
    send: async (payload) => {
      if (fail) throw new Error('unavailable')
      sent.push(payload)
      return true
    },
  })
  trace.record('composer.focus-before')
  assert.doesNotThrow(() => trace.flush())
  await Promise.resolve()
  fail = false
  trace.record('composer.focus-after')
  trace.flush()
  assert.equal(sent[0].data.dropped, 1)
  const throwing = createFocusDebugRecorder({ sourceId: 'host', now: () => 1, schedule() {}, send() { throw new Error('unavailable') } })
  throwing.record('intent.request')
  assert.doesNotThrow(() => throwing.flush())
})

test('DOM tracing records shortcut and input destinations without capturing input or page content', () => {
  const source = readFileSync(new URL('../../src/renderer/features/navigation/lib/focus-debug-log.ts', import.meta.url), 'utf8')
  const listeners = new Map<string, (event: unknown) => void>()
  const tasks: Array<() => void> = []
  const sent: BrowserShellDebugLogPayload[] = []
  class Element {
    tagName = 'TEXTAREA'
    isContentEditable = true
    get value(): string { throw new Error('must not read text') }
    get textContent(): string { throw new Error('must not read content') }
    getBoundingClientRect() { throw new Error('must not force layout') }
  }
  const element = new Element()
  const exports: Record<string, (...args: unknown[]) => unknown> = {}
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, {
    exports,
    require: () => ({ FOCUS_DEBUG_MAX_EVENTS, FOCUS_DEBUG_RUN_ID }),
    Element,
    window: {
      performance: { timeOrigin: 1000, now: () => 2 },
      setTimeout: (callback: () => void) => { tasks.push(callback) },
      addEventListener: (event: string, callback: (event: unknown) => void) => { listeners.set(event, callback) },
      removeEventListener: (event: string) => { listeners.delete(event) },
      browserShell: { debugLog: async (payload: BrowserShellDebugLogPayload) => { sent.push(payload); return true } },
    },
    document: { hasFocus: () => true, visibilityState: 'visible', activeElement: element },
  })
  const cleanup = exports.observeFocusDebugDocument('host', () => ({ intent: { requestId: 7 } })) as () => void
  listeners.get('keydown')!({ key: 't', metaKey: true })
  listeners.get('keydown')!({ key: 'private typed letter', metaKey: false })
  for (let index = 0; index < 10; index += 1) listeners.get('beforeinput')!({ target: element, data: 'private typed text' })
  listeners.get('focusin')!({ type: 'focusin', target: element })
  listeners.get('beforeinput')!({ target: element, data: 'private typed text' })
  tasks.shift()!()
  const serialized = JSON.stringify(sent)
  assert.doesNotMatch(serialized, /private typed/)
  const events = sent[0].data.events as FocusDebugEvent[]
  assert.equal(events.filter(({ event }) => event === 'dom.first-input').length, 2)
  assert.equal(events.filter(({ event }) => event === 'dom.shortcut').length, 1)
  cleanup()
  assert.equal(listeners.size, 0)
})

test('focus trace writer preserves order and rotates bounded logs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-focus-trace-'))
  try {
    const filePath = join(directory, 'focus-race.jsonl')
    const writer = createFocusDebugWriter(filePath, 100)
    for (let sequence = 1; sequence <= 6; sequence += 1) {
      writer.write({ sequence })
      await writer.flush()
    }
    const current = (await readFile(filePath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    const previous = (await readFile(`${filePath}.1`, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.deepEqual([...previous, ...current].map(event => event.sequence), [3, 4, 5, 6])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('unwritable diagnostic path does not reject the logging caller', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-focus-trace-'))
  try {
    const writer = createFocusDebugWriter(directory)
    writer.write({ event: 'intent.request' })
    await assert.doesNotReject(writer.flush())
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('composer diagnostics only project focus metadata from bridge messages', () => {
  const controller = new PageFocusController(() => false)
  controller.update({ requestId: 1, targetTabId: 42, target: 'chat-composer', value: 'private typed text', url: 'https://private.example' })
  assert.deepEqual(controller.getDebugState(), {
    intent: { requestId: 1, targetTabId: 42, target: 'chat-composer' }, revision: 1, pending: true, editorBound: false,
  })
})

test('file logging drops oversized batches and bounds a stalled write queue', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-focus-trace-'))
  try {
    const filePath = join(directory, 'focus-race.jsonl')
    const writer = createFocusDebugWriter(filePath)
    writer.write({ oversized: 'x'.repeat(256 * 1024) })
    for (let sequence = 1; sequence <= 100; sequence += 1) writer.write({ sequence })
    await writer.flush()
    const events = (await readFile(filePath, 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(events.length, 64)
    assert.equal(events.at(-1).sequence, 100)
    assert.ok(events.at(-1).droppedBatches > 0)
    assert.equal(events.some(event => 'oversized' in event), false)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
