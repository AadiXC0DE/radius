import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { JSDOM, VirtualConsole } from 'jsdom'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'


import { createBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'

import { createWidgetsFacade } from '../../src/main/features/browser-harness/user-runtime/facades/widgets.ts'


let id = 990040
async function fixture(html: string, run: (f: any) => Promise<void>) {
  const console = new VirtualConsole()
  console.on('jsdomError', () => {})
  const dom = new JSDOM(`<!doctype html>${html}`, { url: 'https://fixture.test/', virtualConsole: console })
  const globals = globalThis as Record<string, unknown>
  const previous = new Map<string, unknown>()
  for (const key of ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']) {
    previous.set(key, globals[key])
    globals[key] = key === 'window' ? dom.window : (dom.window as any)[key]
  }
  dom.window.Element.prototype.getBoundingClientRect = () => ({ x: 10, y: 10, width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30, toJSON() {} })
  const doc = dom.window.document
  Object.defineProperty(doc, 'elementFromPoint', { value: () => doc.querySelector('button, input'), configurable: true })
  const wc = Object.assign(new EventEmitter(), { id: ++id, isDestroyed: () => false, getZoomFactor: () => 1, getURL: () => 'https://fixture.test/', getTitle: () => 'Fixture', debugger: Object.assign(new EventEmitter(), { isAttached: () => false }) }) as any
  const helper = browserPageHelperFactory() as any
  const session = getBrowserPageSession(wc)
  ;(session as any).helper.callHelper = async (method: string, args: any[] = []) => helper[method](...args)
  const locator = (selector: string) => createBrowserRunLocator(wc, { kind: 'css', value: selector }) as any
  try { await run({ dom, doc, wc, helper, session, locator }) }
  finally {
    releaseBrowserPageSession(wc)
    dom.window.close()
    for (const [key, value] of previous) globals[key] = value
  }
}

import { buildReadonlyPageEvalSource } from '../../src/main/features/browser-harness/page-session/page-eval-facade.ts'
import { serializeScreenshotCapture } from '../../src/main/features/browser-harness/operations/screenshot-evidence.ts'






import { createVerifyFacade } from '../../src/main/features/browser-harness/user-runtime/facades/verify.ts'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
function runtimeOptions(f: any, code: string, overrides: any = {}) {
  return {
    code, timeoutMs: 1000, wc: f.wc,
    context: { identity: { conversationId: `claude-audit-${f.wc.id}` } },
    helpers: {}, actionTraceMode: 'off',
    getDomSummary: async () => ({}), getVisibleDom: async () => ({}), getObservation: async () => ({}),
    captureScreenshot: async () => ({}), captureTargetDelta: async () => ({}), ...overrides,
  } as any
}

test('968.1: Petfinder stale checkbox cannot produce a passing assertion', async () => {
  await fixture('<p>Fixture</p>', async ({ locator, wc }) => {
    const missing = locator('#missing')
    await assert.rejects(missing.isChecked(), /No element|No elements|not found|matched/i)
    const verify = createVerifyFacade({ wc, captureScreenshot: async () => ({}), compactObserve: async () => ({}), recordCheckpoint: () => {} } as any)
    const assertion = await verify.expect(missing, { timeout: 0 }).toBeChecked()
    assert.equal(assertion.ok, false)
  })
})

test('968.2: deferred check commits its prepared target without offscreen pointer input', async () => {
  await fixture('<p>Fixture</p>', async ({ session }) => {
    const calls: string[] = []
    const points: unknown[] = []
    const helper = async (action: string) => {
      calls.push(action)
      if (action === 'checkedStateInfo') return { ok: true, state: 'unknown' }
      if (action === 'clickPrep') return { ok: true, deferredInput: 'click', preparedRef: 'e1', point: { x: 50, y: 2000 } }
      return { ok: true }
    }
    await session.performCheckAction(true, helper, 0, 0, () => {}, Date.now() + 50, undefined, async (x: number, y: number) => { points.push({ x, y }) })
    assert.deepEqual(points, [])
    assert.equal(calls.includes('clickPrepared'), true)
  })
})

test('968.3: after option preserves a requested 10-second action budget', async () => {
  await fixture('<button id="b">Click</button><div id="done"></div>', async ({ locator, session }) => {
    session.performLocatorAction = async (_descriptor: unknown, action: string) => {
      if (action === 'click') { await pause(7200); return { ok: true } }
      return action === 'count' ? 1 : true
    }
    const started = Date.now()
    await locator('#b').click({ timeout: 10000, after: { target: locator('#done'), state: 'attached' } })
    assert.ok(Date.now() - started < 9000)
    await pause(250)
  })
})

test('968.5: stalled mutating capture rejects new tool admissions without releasing viewport ownership', async () => {
  const target = {}
  let release!: () => void
  const first = serializeScreenshotCapture(target, () => new Promise<void>(resolve => { release = resolve }))
  await assert.rejects(serializeScreenshotCapture(target, async () => {}, { queue: false }), /still in progress/)
  let secondStarted = false
  const second = serializeScreenshotCapture(target, async () => { secondStarted = true })
  await pause(25)
  assert.equal(secondStarted, false)
  release()
  await Promise.all([first, second])
  assert.equal(secondStarted, true)
})

test('968.6/10: pressing Escape on body reaches the focused descendant', async () => {
  await fixture('<input id="focused">', async ({ doc, session, locator }) => {
    doc.querySelector('#focused').focus()
    let keys = 0
    session.dispatchKeypress = async () => { keys++ }
    await locator('body').press('Escape', { timeout: 100 })
    assert.equal(keys, 1)
  })
})

test('968.6: a nonmodal open dialog permits typing in an unrelated input', async () => {
  await fixture('<dialog open>Nonmodal</dialog><input id="outside">', async ({ helper }) => {
    const result = await helper.performLocatorAction({ kind: 'css', value: '#outside' }, 'keyboardPrep')
    assert.equal(result.ok, true)
  })
})

test('968.7: concurrent read-traced evals restore the original textContent getter', async () => {
  const dom = new JSDOM('<p>hello</p>', { url: 'https://fixture.test/', runScripts: 'outside-only' })
  try {
    const original = Object.getOwnPropertyDescriptor(dom.window.Node.prototype, 'textContent')!.get
    const source = buildReadonlyPageEvalSource({ source: 'async () => { await Promise.resolve(); return document.querySelector("p").textContent }', sourceKind: 'function', serializedArgs: '[]', traceReads: true })
    const results = await Promise.all([dom.window.eval(source), dom.window.eval(source)])
    assert.deepEqual(results.map((x: any) => x.value), ['hello', 'hello'])
    assert.equal(Object.getOwnPropertyDescriptor(dom.window.Node.prototype, 'textContent')!.get, original)
  } finally { dom.window.close() }
})

test('968.9: same-document query updates preserve a stable combobox through selection', async () => {
  const wc: any = Object.assign(new EventEmitter(), { getURL: () => url })
  let url = 'https://fixture.test/'
  let value = ''
  let selections = 0
  const field: any = {
    click: async () => {}, clear: async () => { value = '' },
    type: async (text: string) => { value = text; url = 'https://fixture.test/?q=Boston'; wc.emit('did-start-navigation', {}, url, true, true) },
    fill: async () => {}, press: async () => {}, count: async () => 1, isVisible: async () => true,
    getAttribute: async () => null,
    evaluate: async (fn: any) => fn({ value, getAttribute: () => null, textContent: value }),
    all: async () => [field], first: () => field,
  }
  const option: any = { ...field, click: async () => { selections++; value = 'Boston (BOS)' }, evaluate: async (fn: any) => fn({ innerText: 'Boston (BOS)', textContent: 'Boston (BOS)', getAttribute: () => null }) }
  const roots: any = { locator: () => field, getByRole: (role: string) => role === 'option' ? { all: async () => [option] } : field, getByText: () => field }
  const widgets: any = createWidgetsFacade({ wc, roots, getObservation: async () => ({ url }), snapshotLocator: async (loc: any) => Promise.all((await loc.all()).map(async (locator: any) => ({ locator, text: await locator.evaluate((node: any) => node.innerText || node.textContent || '') }))) })
  const result = await widgets.setCombobox(field, 'Boston', { choose: 'Boston (BOS)' })
  assert.equal(result.ok, true)
  assert.equal(selections, 1)
})


test('required reads preserve false/null and evaluateAll can return an arbitrary error-shaped object', async () => {
  await fixture('<input id="box" type="checkbox">', async ({ locator }) => {
    assert.equal(await locator('#box').isChecked(), false)
    assert.equal(await locator('#box').getAttribute('data-missing'), null)
    const output = await locator('#box').evaluateAll(() => ({ ok: false, error: 'application data' }))
    assert.deepEqual(output, { ok: false, error: 'application data' })
  })
})

test('press can focus a nonfocusable grid but real modal and inert protections remain', async () => {
  await fixture('<div id="grid" role="grid">Grid</div><dialog open aria-modal="true">Modal</dialog><input id="outside"><div inert><input id="inert"></div>', async ({ doc, helper, session, locator }) => {
    assert.equal((await helper.performLocatorAction({ kind: 'css', value: '#outside' }, 'keyboardPrep')).ok, false)
    doc.querySelector('dialog').remove()
    assert.equal((await helper.performLocatorAction({ kind: 'css', value: '#inert' }, 'keyboardPrep')).ok, false)
    let keys = 0
    session.dispatchKeypress = async () => { keys++ }
    await locator('#grid').press('ArrowDown', { timeout: 100 })
    assert.equal(keys, 1)
    assert.equal(doc.querySelector('#grid').getAttribute('tabindex'), '-1')
    doc.querySelector('#outside').focus()
    assert.equal(doc.querySelector('#grid').hasAttribute('tabindex'), false)
  })
})

test('read wrappers restore correctly when the newer evaluation completes first', async () => {
  const dom = new JSDOM('<p>hello</p>', { url: 'https://fixture.test/', runScripts: 'outside-only' })
  try {
    const original = Object.getOwnPropertyDescriptor(dom.window.Node.prototype, 'textContent')!.get
    const slow = buildReadonlyPageEvalSource({ source: 'async () => { await new Promise(r => setTimeout(r, 30)); return document.querySelector("p").textContent }', sourceKind: 'function', serializedArgs: '[]', traceReads: true })
    const fast = buildReadonlyPageEvalSource({ source: '() => document.querySelector("p").textContent', sourceKind: 'function', serializedArgs: '[]', traceReads: true })
    const pending = dom.window.eval(slow)
    await dom.window.eval(fast)
    await pending
    assert.equal(Object.getOwnPropertyDescriptor(dom.window.Node.prototype, 'textContent')!.get, original)
  } finally { dom.window.close() }
})


test('overlay recovery is never replayed after a lost acknowledgement in either frame', async () => {
  const { HelperWorld } = await import('../../src/main/features/browser-harness/page-session/helper-world.ts')
  for (const inFrame of [false, true]) {
    let evaluations = 0
    const helper = new HelperWorld({ send: async (_method: string, _params: unknown, _session: unknown, label: string) => {
      evaluations++
      assert.equal(label, 'locator.overlayRecovery')
      throw new Error('Cannot find context with specified id')
    } } as any)
    helper.ensureMainWorldContext = async () => 1
    helper.ensureFrameContext = async () => 2
    const args = [{ kind: 'css', value: '#close' }, 'overlayRecovery', { kind: 'dismiss', cssPath: '#close' }]
    await assert.rejects(inFrame ? helper.callHelperInFrame('frame-session', 'frame', 'performLocatorAction', args)
      : helper.callHelper('performLocatorAction', args), /Cannot find context/)
    assert.equal(evaluations, 1)
  }
})
