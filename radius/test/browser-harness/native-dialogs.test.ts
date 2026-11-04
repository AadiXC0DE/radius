import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { JavaScriptDialogRegistry, javaScriptDialogs, nativeDialogSnapshot, readOrNativeDialog } from '../../src/main/features/dialogs/javascript-dialog-registry.ts'
import { createDialogsFacade } from '../../src/main/features/browser-harness/user-runtime/facades/dialogs.ts'
import { noteBrowserInputDispatch, runWithBrowserOperation } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'
import { AgentPage } from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents } from './helpers/session-fakes.ts'
import { CdpTransport } from '../../src/main/features/browser-harness/page-session/cdp-transport.ts'
import { createBrowserRunLocator } from '../../src/main/features/browser-harness/user-runtime/locators/builder.ts'
import { getBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'

test('native dialog identity is target scoped and decisions are exactly once under reentry', async () => {
  const registry = new JavaScriptDialogRegistry()
  let closes = 0
  const prompt = registry.open(11, { kind: 'confirm', origin: 'https://example.com', message: 'Continue?' }, () => {
    closes++
    assert.equal(prompt.finish({ action: 'cancel' }), false)
  })
  assert.equal(registry.list(12).length, 0)
  assert.equal(registry.finish(12, prompt.id, { action: 'accept' }), false)
  assert.equal(prompt.finish({ action: 'accept' }), true)
  assert.deepEqual(await prompt.result, { action: 'accept' })
  assert.equal(closes, 1)
  const replacement = registry.open(11, { kind: 'confirm', origin: 'https://example.com', message: 'Continue?' }, () => {})
  assert.notEqual(replacement.id, prompt.id)
  assert.equal(prompt.finish({ action: 'cancel' }), false)
  registry.cancelTarget(11)
  assert.deepEqual(await replacement.result, { action: 'closed' })
})

test('facade observes pre-attachment prompts and accepts empty prompt text; stale and expired responses fail', async () => {
  const wc = new FakeWebContents(923)
  const facade = createDialogsFacade(wc.asWebContents())
  const prompt = javaScriptDialogs.open(wc.id, { kind: 'prompt', origin: 'https://example.com', message: 'Name?', defaultValue: 'default' }, () => {})
  assert.equal(facade.list()[0].id, prompt.id)
  assert.match(nativeDialogSnapshot(wc.id)!.ax.text, /tab.dialogs.accept/)
  await assert.rejects(() => runWithBrowserOperation({ assertActive: () => { throw new Error('expired') } }, () => facade.dismiss(prompt.id)), /expired/)
  assert.equal((await facade.accept(prompt.id, { text: '' })).ok, true)
  assert.deepEqual(await prompt.result, { action: 'accept', value: '' })
  await assert.rejects(() => facade.dismiss(prompt.id), /no longer pending/)
})

test('all dialog kinds can be dismissed without page execution; cancellation leaves no stale prompt', async () => {
  const wc = new FakeWebContents(924)
  for (const kind of ['alert', 'confirm', 'prompt', 'beforeunload'] as const) {
    const prompt = javaScriptDialogs.open(wc.id, { kind, origin: '', message: 'Test' }, () => {})
    await createDialogsFacade(wc.asWebContents()).dismiss(prompt.id)
    assert.deepEqual(await prompt.result, { action: 'cancel' })
  }
  assert.equal(nativeDialogSnapshot(wc.id), null)
})

test('a claim with a pre-existing dialog skips DOM readiness and viewport probes', async () => {
  const wc = new FakeWebContents(925, 'https://example.com')
  const cdp = new FakeCdp()
  cdp.evaluatePageFunctionImpl = async () => { throw new Error('modal renderer must not be probed') }
  const page = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
  const prompt = javaScriptDialogs.open(wc.id, { kind: 'beforeunload', origin: '', message: 'Leave?' }, () => {})
  await page.prepareForControl()
  page.markReady()
  assert.equal(await page.ensureDesktopViewport(), false)
  prompt.finish({ action: 'closed' })
  await page.releaseBackgroundControl()
})

test('a dialog opening during a claim interrupts both a document probe and a readiness wait', async () => {
  for (const phase of ['probe', 'readiness']) {
    const wc = new FakeWebContents(935, 'https://example.com')
    const cdp = new FakeCdp()
    let resume!: () => void
    let entered!: () => void
    const started = new Promise<void>(resolve => { entered = resolve })
    const blocked = () => new Promise<void>(resolve => { resume = resolve; entered() })
    cdp.evaluatePageFunctionImpl = async () => {
      if (phase === 'probe') await blocked()
      return wc.getURL()
    }
    cdp.waitForLoadStateImpl = async () => { if (phase === 'readiness') await blocked() }
    const page = new AgentPage({ wc: wc.asWebContents(), cdp, kind: 'borrowed', presentation: 'projected' })
    let finished = false
    const claim = page.prepareForControl({ timeoutMs: 1000 }).then(() => { finished = true })
    await started
    const prompt = javaScriptDialogs.open(wc.id, { kind: 'alert', origin: '', message: 'During claim' }, () => {})
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(finished, true, `${phase} must not wait for the paused renderer`)
    assert.equal(page.restoredDocumentPending, false)
    resume()
    await claim
    prompt.finish({ action: 'closed' })
    await page.releaseBackgroundControl()
  }
})

test('CDP dialogs are observed and answered on their exact session, and detach retires stale ids', async () => {
  const wc = new FakeWebContents(926)
  const source = new EventEmitter()
  const commands: unknown[] = []
  Object.assign(source, {
    isAttached: () => true,
    sendCommand: async (method: string, params: unknown, sessionId?: string) => { commands.push({ method, params, sessionId }); return {} },
  })
  Object.assign(wc, { debugger: source })
  const transport = new CdpTransport(wc.asWebContents())
  await transport.attach()
  commands.length = 0
  source.emit('message', {}, 'Page.javascriptDialogOpening', { type: 'prompt', message: 'Name?', url: 'https://example.com', defaultPrompt: 'default' }, 'child-frame')
  const facade = createDialogsFacade(wc.asWebContents())
  const prompt = facade.list()[0]
  await facade.accept(prompt.id, { text: '' })
  assert.deepEqual(commands, [{ method: 'Page.handleJavaScriptDialog', params: { accept: true, promptText: '' }, sessionId: 'child-frame' }])
  commands.length = 0
  source.emit('message', {}, 'Page.javascriptDialogOpening', { type: 'alert', message: 'Main frame' }, '')
  await facade.accept(facade.list()[0].id)
  assert.deepEqual(commands, [{ method: 'Page.handleJavaScriptDialog', params: { accept: true }, sessionId: undefined }])
  source.emit('message', {}, 'Page.javascriptDialogOpening', { type: 'confirm', message: 'Continue?' })
  const stale = facade.list()[0].id
  source.emit('detach')
  assert.deepEqual(facade.list(), [])
  await assert.rejects(facade.accept(stale), /no longer pending/)
})

test('native presentation adopts a CDP prompt id and makes exactly one native decision', async () => {
  const registry = new JavaScriptDialogRegistry()
  const input = { kind: 'confirm' as const, origin: 'https://example.com', message: 'Continue?' }
  let cdpResponses = 0, nativeCloses = 0
  const cdp = registry.openCdp(927, input, () => { cdpResponses++ })!
  const native = registry.open(927, input, () => { nativeCloses++ })
  assert.equal(native.id, cdp.id)
  assert.equal(registry.list(927).length, 1)
  registry.cancelTarget(927, 'cdp')
  assert.equal(registry.list(927).length, 1, 'detaching CDP cannot dismiss native UI')
  await registry.respond(927, native.id, { action: 'accept' })
  assert.equal(cdpResponses, 0)
  assert.equal(nativeCloses, 1)
  assert.deepEqual(await native.result, { action: 'accept' })
})

test('a native dialog interrupts a blocked page observation, including late read failure', async () => {
  let rejectRead!: (error: Error) => void
  const observation = readOrNativeDialog(928, () => new Promise<string>((_resolve, reject) => { rejectRead = reject }), snapshot => snapshot.ax.text)
  const prompt = javaScriptDialogs.openCdp(928, { kind: 'alert', origin: '', message: 'Late dialog' }, () => {})!
  assert.match(await observation, /Late dialog/)
  rejectRead(new Error('old read was canceled'))
  prompt.finish({ action: 'closed' })
})

test('CDP response errors propagate rather than reporting a successful decision', async () => {
  const wc = new FakeWebContents(929)
  const prompt = javaScriptDialogs.openCdp(wc.id, { kind: 'confirm', origin: '', message: 'Test' }, async () => { throw new Error('target gone') })!
  await assert.rejects(createDialogsFacade(wc.asWebContents()).accept(prompt.id), /target gone/)
  assert.deepEqual(javaScriptDialogs.list(wc.id), [])
})

test('a dialog-interrupted locator returns promptly and cannot dispatch late continuation input', async () => {
  const wc = new FakeWebContents(930)
  Object.assign(wc, { getZoomFactor: () => 1 })
  const session = getBrowserPageSession(wc.asWebContents())
  let resume!: () => void
  let lateError = ''
  let finished!: () => void
  const continuation = new Promise<void>(resolve => { finished = resolve })
  session.performLocatorAction = async () => {
    noteBrowserInputDispatch('Input.dispatchMouseEvent')
    const gate = new Promise<void>(resolve => { resume = resolve })
    javaScriptDialogs.openCdp(wc.id, { kind: 'beforeunload', origin: '', message: 'Leave?' }, () => {})
    await gate
    try { noteBrowserInputDispatch('late second click') } catch (error) { lateError = String(error) } finally { finished() }
    return { ok: true }
  }
  session.compactObserve = async () => ({})
  const locator = createBrowserRunLocator(wc.asWebContents(), { kind: 'css', value: '#leave' }) as { click: () => Promise<Record<string, unknown>> }
  const result = await locator.click()
  assert.equal(result.completion, 'paused-by-dialog')
  assert.equal(result.inputDispatched, true)
  const pending = javaScriptDialogs.list(wc.id)[0]
  await createDialogsFacade(wc.asWebContents()).dismiss(pending.id)
  resume()
  await continuation
  assert.match(lateError, /ended; further input is canceled/)
})
