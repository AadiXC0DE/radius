import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { JSDOM, VirtualConsole } from 'jsdom'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import { CdpTransport } from '../../src/main/features/browser-harness/page-session/cdp-transport.ts'
import { noteBrowserInputDispatch, runWithBrowserOperation, withBrowserOperationTimeout } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'
import { createBrowserRunLocator, snapshotBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'
import { runBrowserHarnessCode } from '../../src/main/features/browser-harness/user-runtime/main.ts'
import { createWidgetsFacade } from '../../src/main/features/browser-harness/user-runtime/facades/widgets.ts'
import { createAxFacade } from '../../src/main/features/browser-harness/user-runtime/facades/ax.ts'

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

test('optional attributes distinguish present, empty, absent, and missing elements through the public locator', async () => {
  await fixture('<input id="city" placeholder="City" data-empty="">', async ({ locator }) => {
    assert.equal(await locator('#city').getAttribute('placeholder'), 'City')
    assert.equal(await locator('#city').getAttribute('data-empty'), '')
    assert.equal(await locator('#city').getAttribute('data-testid'), null)
    await assert.rejects(locator('#missing').getAttribute('data-testid'), /element not found/)
  })
})

test('unsupported options fail before any action for locator and AX aliases', async () => {
  await fixture('<input id="city">', async ({ locator, session, wc, helper, doc }) => {
    let calls = 0
    session.performLocatorAction = async () => { calls++; return { ok: true } }
    const loc = locator('#city')
    for (const [method, args] of [
      ['fill', ['x', { force: true }]], ['check', [{ force: true }]], ['setChecked', [true, { force: true }]],
      ['click', [{ trial: true }]], ['press', ['Enter', { delay: 20 }]], ['type', ['x', { delay: 10 }]],
      ['clear', [{ typo: true }]], ['press', ['Enter', { modifiers: ['bad'] }]], ['click', [{ force: 'yes' }]],
    ] as Array<[string, unknown[]]>) assert.throws(() => loc[method](...args), /Supported options:.*No action was started/)
    const ref = helper._axInternals.axRefFor(doc.querySelector('input'))
    const ax = createAxFacade({ wc }) as any
    assert.throws(() => ax.fill(ref, 'x', { force: true }), /unsupported option "force"/)
    assert.throws(() => ax.check(ref, { force: true }), /unsupported option "force"/)
    assert.throws(() => ax.press(ref, 'Enter', { timeout: 'soon' }), /timeout must be a non-negative finite number/)
    assert.equal(calls, 0)
    await loc.fill('x', {})
    assert.equal(calls, 1)
  })
})

test("Playwright's { timeout } on an action is accepted as the settle budget, clamped", async () => {
  // fleet-50-1006 sweep: E1/S12b wrote click({ timeout }) and were refused with
  // "unsupported option"; models write this constantly, so honour it instead.
  await fixture('<button id="go">Go</button><input id="city">', async ({ locator, session }) => {
    const budgets: Array<number | undefined> = []
    session.performLocatorAction = async (_descriptor: unknown, _action: string, payload: Record<string, unknown>) => {
      budgets.push(typeof payload?.settleTimeoutMs === 'number' ? payload.settleTimeoutMs : undefined)
      return { ok: true }
    }
    await locator('#go').click({ timeout: 1500 })
    await locator('#go').click({ timeoutMs: 2500 })
    await locator('#city').fill('x', { timeout: 10 })
    await locator('#city').fill('x', { timeout: 120_000 })
    await locator('#go').click()
    assert.deepEqual(budgets, [1500, 2500, 100, 30_000, 5_000])
  })
})

test('covered keyboard-operable range accepts keys, but disabled and modal-blocked targets do not', async () => {
  await fixture('<input id="range" type="range"><span id="cover">Track</span>', async ({ doc, session, locator }) => {
    Object.defineProperty(doc, 'elementFromPoint', { value: () => doc.querySelector('#cover'), configurable: true })
    let keys = 0
    session.dispatchKeypress = async () => { assert.equal(doc.activeElement, doc.querySelector('#range')); keys++ }
    await locator('#range').press('ArrowRight')
    assert.equal(keys, 1)
    doc.querySelector('#range').disabled = true
    const disabled = await session.performLocatorAction({ kind: 'css', value: '#range' }, 'press', { key: 'ArrowRight' })
    assert.equal(disabled.ok, false)
    doc.querySelector('#range').disabled = false
    doc.body.insertAdjacentHTML('beforeend', '<div role="dialog" aria-modal="true">Sign in</div>')
    const modal = await session.performLocatorAction({ kind: 'css', value: '#range' }, 'press', { key: 'ArrowRight' })
    assert.match(modal.error, /modal dialog/)
    assert.equal(keys, 1)
    await assert.rejects(locator('#range').fill('30'), /fill does not support range inputs/)
  })
})

test('semantic locator waits for insertion while a removed explicit ref never retargets a replacement', async () => {
  await fixture('<button id="old">Old</button>', async ({ doc, helper, session }) => {
    let clicks = 0
    session.dispatchMouseClick = async () => { clicks++ }
    const old = doc.querySelector('#old')
    const ref = helper._axInternals.axRefFor(old)
    old.replaceWith(old.cloneNode(true))
    const stale = await session.performLocatorAction({ kind: 'ref', value: ref }, 'click', { settleTimeoutMs: 200 })
    assert.equal(stale.ok, false)
    assert.equal(clicks, 0)
    doc.querySelector('#old').remove()
    setTimeout(() => { doc.body.innerHTML = '<button id="later">Later</button>' }, 25)
    const result = await session.performLocatorAction({ kind: 'css', value: '#later' }, 'click', { settleTimeoutMs: 300 })
    assert.equal(result.ok, true)
    assert.equal(clicks, 1)
  })
})

test('postcondition waits for delayed dialog removal and never repeats the click', async () => {
  await fixture('<button id="close">Close</button><div role="dialog">Newsletter</div>', async ({ doc, session, locator }) => {
    let clicks = 0
    session.dispatchMouseClick = async () => { clicks++; setTimeout(() => doc.querySelector('[role=dialog]')?.remove(), 60) }
    const result = await locator('#close').click({ after: { target: locator('[role=dialog]'), state: 'hidden' } })
    assert.equal(clicks, 1)
    assert.equal(doc.querySelector('[role=dialog]'), null)
    assert.deepEqual(result.postcondition, { state: 'hidden', verified: true })
    assert.deepEqual(result.page.dialogs, [])
  })
})

test('checkbox waits for committed checked state beyond the old 500ms window, clicking only once', async () => {
  await fixture('<input type="checkbox" id="filter">', async ({ doc, session, locator }) => {
    let clicks = 0
    session.dispatchMouseClick = async () => { clicks++; setTimeout(() => { doc.querySelector('#filter').checked = true }, 650) }
    const result = await locator('#filter').check()
    assert.equal(clicks, 1)
    assert.equal(result.postcondition.verified, true)
    assert.equal(await locator('#filter').isChecked(), true)
  })
})

test('timed-out preparation cannot send a late native or forced click', async () => {
  await fixture('<button>Go</button>', async ({ session }) => {
    for (const forced of [false, true]) {
      let finish!: (v: unknown) => void
      let calls = 0
      ;(session as any).helper.callHelper = () => { calls++; return new Promise(resolve => { finish = resolve }) }
      session.dispatchMouseClick = async () => { throw new Error('late click escaped') }
      const promise = withBrowserOperationTimeout(() => session.performLocatorAction({ kind: 'css', value: 'button' }, 'click', { force: forced }), 10, 'test.click')
      await assert.rejects(promise, /canceled before dispatch/)
      finish({ ok: true, point: { x: 1, y: 1 }, ...(forced ? { deferredInput: 'click' } : {}) })
      await new Promise(resolve => setTimeout(resolve, 10))
      assert.equal(calls, 1, 'must not commit a forced click after late prep')
    }
  })
})

test('cancellation is rechecked after CDP attach; dispatched input reports uncertainty', async () => {
  const controller = new AbortController()
  const commands: string[] = []
  const debuggerApi = Object.assign(new EventEmitter(), { sendCommand: async (method: string) => { commands.push(method); return new Promise(() => {}) } })
  const transport = new CdpTransport({ debugger: debuggerApi } as any)
  transport.attach = async () => { controller.abort(new Error('cell ended')) }
  await assert.rejects(runWithBrowserOperation({ assertActive: () => controller.signal.throwIfAborted() }, () => transport.send('Input.insertText', { text: 'x' })), /cell ended/)
  assert.deepEqual(commands, [])
  transport.attach = async () => {}
  await assert.rejects(withBrowserOperationTimeout(() => transport.send('Input.insertText', { text: 'x' }), 10, 'test.type'), /already dispatched.*uncertain/)
  assert.deepEqual(commands, ['Input.insertText'])
})


test('failed runtime cells retain the successful prefix and failing operation with trace mode off', async () => {
  await fixture('<input id="city" placeholder="City">', async ({ wc }) => {
    const result = await runBrowserHarnessCode({
      code: `await tab.playwright.locator('#city').getAttribute('placeholder'); await tab.playwright.locator('#city').fill('NY', {force: true});`,
      timeoutMs: 1000, wc, context: undefined, helpers: {}, actionTraceMode: 'off',
      getDomSummary: async () => ({}), getVisibleDom: async () => ({}), getObservation: async () => ({}),
      captureScreenshot: async () => ({}), captureTargetDelta: async () => ({}),
    })
    assert.equal(result.ok, false)
    assert.match(String(result.error), /unsupported option "force"/)
    const progress = result.partialProgress as any
    assert.equal(progress.inputDispatch.count, 0)
    assert.ok(progress.operations.some((op: any) => op.method.endsWith('.getAttribute') && op.status === 'returned'))
    assert.ok(progress.operations.some((op: any) => op.method.endsWith('.fill') && op.status === 'threw'))
    assert.ok((result.reviewEvidence as any).operations.length > 0)
  })
})

test('check waits for an inserted checkbox but fails on ambiguous targets without clicking', async () => {
  await fixture('<div id="host"></div>', async ({ doc, session, locator }) => {
    let clicks = 0
    session.dispatchMouseClick = async () => { clicks++; doc.querySelector('input').checked = true }
    setTimeout(() => { doc.querySelector('#host').innerHTML = '<input type="checkbox" id="later">' }, 25)
    assert.equal((await locator('#later').check()).ok, true)
    assert.equal(clicks, 1)
    doc.querySelector('#host').insertAdjacentHTML('beforeend', '<input type="checkbox" checked>')
    await assert.rejects(locator('input').check(), /strict mode violation/)
    assert.equal(clicks, 1)
  })
})

// Real helper + locator path: only native input delivery is simulated by JSDOM.
async function comboboxFixture(html: string, run: (f: any) => Promise<void>) {
  await fixture(`<input id="city" role="combobox" aria-label="City" aria-controls="choices" aria-expanded="true">${html}`, async (f) => {
    const { doc, dom, wc, session, locator } = f
    const input = doc.querySelector('input')
    const clicks: string[] = []
    let types = 0
    const rect = (node: Element) => {
      const x = 10 + Array.from(doc.querySelectorAll('*')).indexOf(node) * 120
      return { x, y: 10, width: 100, height: 20, top: 10, left: x, right: x + 100, bottom: 30, toJSON() {} }
    }
    dom.window.Element.prototype.getBoundingClientRect = function () { return rect(this) }
    Object.defineProperty(doc, 'elementFromPoint', { configurable: true, value: (x: number) => Array.from(doc.querySelectorAll('*')).find((n: any) => Math.abs(rect(n).x + 50 - x) < 1) })
    session.dispatchMouseClick = async ({ x }: { x: number }) => {
      noteBrowserInputDispatch('Input.dispatchMouseEvent')
      const node = doc.elementFromPoint(x, 20)
      clicks.push(node.id)
      node.focus()
      node.click()
    }
    session.dispatchKeypress = async ({ key }: { key: string }) => {
      noteBrowserInputDispatch('Input.dispatchKeyEvent')
      if (key === 'Backspace') input.value = ''
    }
    session.insertText = async (text: string) => { noteBrowserInputDispatch('Input.insertText'); types++; input.value += text }
    const roots = {
      locator,
      getByRole: (role: string) => locator(`[role="${role}"]`),
      getByText: () => locator('#city'),
    }
    let afterSnapshot: (() => void) | undefined
    const actions: Array<Record<string, unknown>> = []
    const widgets = createWidgetsFacade({ wc, roots, getObservation: async () => ({ url: wc.getURL() }),
      recordAction: (entry) => { actions.push(entry) },
      snapshotLocator: async (loc, options) => {
        const result = await snapshotBrowserRunLocator(wc, loc, options)
        if (options) { afterSnapshot?.(); afterSnapshot = undefined }
        return result as any
      },
    }) as any
    await run({ ...f, input, clicks, widgets, actions, types: () => types, afterSnapshot: (fn: () => void) => { afterSnapshot = fn } })
  })
}

test('combobox ignores aggregate group labels and reports navigation rows without clicking them', async () => {
  await comboboxFixture('<ul id="choices"><li id="places">Places<ul><li id="ny">New York NY</li></ul></li><li id="agents">Agents<ul><li id="agent"><a href="/agents/nyc">Agent - New York City</a></li></ul></li></ul>', async ({ widgets, locator, clicks, doc, input, actions }) => {
    const bad = await widgets.setCombobox(locator('#city'), 'New York', { choose: /New York, NY|New York City/i })
    assert.equal(bad.code, 'navigation_option')
    assert.deepEqual(bad.availableOptions, ['New York NY', 'Agent - New York City'])
    assert.equal(bad.selectionDispatched, false)
    assert.deepEqual(actions.at(-1), {
      action: 'COMBOBOX', source: 'tab.radiuswright.setCombobox', ok: false,
      target: 'New York', option: 'Agent - New York City', code: 'navigation_option',
      phase: 'resolve_option', queryEntered: true, inputDispatched: true,
      completedPhases: ['resolve_control', 'focus_query', 'clear_query', 'enter_query'],
      dispatchedPhases: ['focus_query', 'clear_query', 'enter_query'], phaseErrors: [],
      selectionAttempted: false, selectionDispatched: false, pageChanged: false,
      error: bad.error,
    })
    assert.ok(clicks.every((id: string) => id === 'city'))
    doc.querySelector('#ny').onclick = () => { input.value = 'New York NY' }
    const good = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', exact: true })
    assert.equal(good.ok, true)
    assert.equal(good.selectionDispatched, true)
    assert.equal(actions.at(-1).action, 'COMBOBOX')
    assert.equal(actions.at(-1).queryEntered, true)
    assert.equal(actions.at(-1).code, 'committed')
    assert.equal(clicks.filter((id: string) => id === 'ny').length, 1)
  })
})

test('combobox refuses duplicate matches including ones beyond the former 12-row limit', async () => {
  await comboboxFixture(`<ul id="choices"><li>New York NY</li>${Array.from({ length: 20 }, (_, i) => `<li>Other ${i}</li>`).join('')}<li>New York NY</li></ul>`, async ({ widgets, locator, clicks }) => {
    const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', exact: true })
    assert.equal(result.code, 'ambiguous_match')
    assert.equal(result.selectionAttempted, false)
    assert.ok(clicks.every((id: string) => id === 'city'))
  })
})

test('combobox snapshots survive reordering but never retarget a replacement or changed label', async () => {
  for (const mutation of ['reorder', 'replace', 'relabel']) {
    await comboboxFixture('<ul id="choices"><li id="ny">New York NY</li><li id="la">Los Angeles CA</li></ul>', async ({ widgets, locator, doc, input, afterSnapshot, clicks }) => {
      const ny = doc.querySelector('#ny')
      ny.onclick = () => { input.value = 'New York NY' }
      afterSnapshot(() => {
        if (mutation === 'reorder') ny.parentNode.append(ny)
        if (mutation === 'replace') ny.replaceWith(ny.cloneNode(true))
        if (mutation === 'relabel') ny.textContent = 'Another city'
      })
      const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', exact: true })
      assert.equal(result.ok, mutation === 'reorder', mutation)
      assert.equal(result.selectionDispatched, mutation === 'reorder', mutation)
      assert.equal(clicks.includes('la'), false)
      if (mutation !== 'reorder') assert.match(result.error, /element not found|stale/)
    })
  }
})

test('combobox stops after same-URL navigation, preserving selection dispatch and cleaning up listeners', async () => {
  await comboboxFixture('<ul id="choices"><li id="ny">New York NY</li></ul>', async ({ widgets, locator, doc, wc, clicks, types }) => {
    doc.querySelector('#ny').onclick = () => wc.emit('did-start-navigation', {}, wc.getURL(), false, true)
    const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY' })
    assert.equal(result.code, 'page_changed')
    assert.equal(result.phase, 'verify_commit')
    assert.equal(result.selectionDispatched, true)
    assert.equal(result.pageChanged, true)
    assert.equal(types(), 1)
    assert.equal(clicks.filter((id: string) => id === 'ny').length, 1)
    assert.equal(wc.listenerCount('did-start-navigation'), 0)
  })
})

test('combobox waits for commit but does not mistake an unchanged query for selection', async () => {
  for (const commit of [false, true]) {
    await comboboxFixture('<ul id="choices"><li id="ny">New York NY</li></ul>', async ({ widgets, locator, doc, input, clicks, types }) => {
      doc.querySelector('#ny').onclick = () => {
        if (commit) setTimeout(() => { input.value = 'New York NY'; input.setAttribute('aria-expanded', 'false') }, 180)
      }
      const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', timeoutMs: 1000 })
      assert.equal(result.ok, commit)
      if (!commit) assert.equal(result.code, 'commit_not_observed')
      assert.equal(types(), 1)
      assert.equal(clicks.filter((id: string) => id === 'ny').length, 1)
    })
  }
})

test('owned empty suggestion panel never falls back to a sibling listbox', async () => {
  await comboboxFixture('<ul id="choices"></ul><ul role="listbox"><li role="option" id="sibling">New York NY</li></ul>', async ({ widgets, locator, clicks }) => {
    const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', timeoutMs: 1000 })
    assert.equal(result.code, 'no_match')
    assert.deepEqual(result.availableOptions, [])
    assert.equal(clicks.includes('sibling'), false)
  })
})

test('widget refs cannot resolve after helper reinstall even when eN is reused', async () => {
  await fixture('<input id="city">', async ({ wc, locator, doc }) => {
    const [snapshot] = await snapshotBrowserRunLocator(wc, locator('#city'), false)
    const newHelper = browserPageHelperFactory() as any
    newHelper._axInternals.axRefFor(doc.querySelector('input'))
    assert.equal(await newHelper.performLocatorAction(snapshot.locator.__descriptor, 'count'), 0)
  })
})

test('navigation combobox verifies an explicit destination and rejects unrelated agent URLs before selection', async () => {
  for (const href of ['/rent/new-york', '/agents/new-york']) {
    await comboboxFixture(`<ul id="choices"><li id="ny" role="option"><a href="${href}">New York NY</a></li></ul>`, async ({ widgets, locator, doc, wc, clicks }) => {
      let url = wc.getURL()
      wc.getURL = () => url
      doc.querySelector('#ny').onclick = (event: Event) => {
        event.preventDefault()
        wc.emit('did-start-navigation', {}, 'https://fixture.test' + href, false, true)
        url = 'https://fixture.test' + href
      }
      const result = await widgets.setCombobox(locator('#city'), 'New York', { choose: 'New York NY', expectUrl: 'https://fixture.test/rent/new-york' })
      assert.equal(result.ok, href === '/rent/new-york')
      assert.equal(result.code, href === '/rent/new-york' ? 'navigated' : 'unexpected_destination')
      assert.equal(result.selectionDispatched, href === '/rent/new-york')
      assert.equal(clicks.filter((id: string) => id === 'ny').length, href === '/rent/new-york' ? 1 : 0)
    })
  }
})

test('combobox preserves a preparation error and rejects unsupported options without input', async () => {
  await comboboxFixture('<ul id="choices"><li>New York NY</li></ul>', async ({ widgets, locator, input, clicks, types }) => {
    await assert.rejects(widgets.setCombobox(locator('#city'), 'NY', { force: true }), /unsupported option "force"/)
    assert.equal(clicks.length, 0)
    input.disabled = true
    const result = await widgets.setCombobox(locator('#city'), 'NY')
    assert.equal(result.code, 'action_failed')
    assert.equal(result.phase, 'enter_query')
    assert.match(result.error, /not enabled/)
    assert.equal(result.inputDispatched, false)
    assert.equal(types(), 0)
  })
})
