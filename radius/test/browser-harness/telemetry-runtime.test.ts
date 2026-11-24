import test from 'node:test'
import assert from 'node:assert/strict'
import { assertBrowserOperationActive } from '../../src/main/features/browser-harness/page-session/operation-scope.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { EventEmitter } from 'node:events'
import { JSDOM, VirtualConsole } from 'jsdom'
import { browserPageHelperFactory } from '../../src/main/features/browser-harness/page-session/helper-source.ts'
import { getBrowserPageSession, releaseBrowserPageSession } from '../../src/main/features/browser-harness/page-session/index.ts'
import type { WebContents } from 'electron'
import { runBrowserHarnessCode } from '../../src/main/features/browser-harness/user-runtime/main.ts'
import { traceBrowserTool } from '../../src/main/features/browser-harness/telemetry/scope.ts'
import { AgentPage } from '../../src/main/features/browser-harness/session/agent-page.ts'
import { FakeCdp, FakeWebContents, makeHarnessContext } from './helpers/session-fakes.ts'
import type { BrowserTelemetryEvent, BrowserTelemetryProperties } from '@inspector/contracts'

const metadata = { tool: 'browser_run', provider: 'codex', app_version: '1.0.0', build_sha: 'unknown', release_channel: 'nightly', environment: 'eval', timeout_ms: 1000, unresolved_after_ms: 61000 } as const
async function observe(run: () => Promise<unknown>) {
  const events: Array<{ event: BrowserTelemetryEvent; properties: BrowserTelemetryProperties }> = []
  const result = await traceBrowserTool(metadata, (event, properties) => { events.push({ event, properties }) }, async admit => { admit(); return run() })
  return { result: result as Record<string, unknown>, events, metrics: events[1].properties }
}
type RuntimeOptions = Parameters<typeof runBrowserHarnessCode>[0]
function options(wc: WebContents, code: string, extra: Partial<RuntimeOptions> = {}): RuntimeOptions {
  return { code, timeoutMs: 1000, wc, helpers: {}, actionTraceMode: 'off' as const,
    context: makeHarnessContext({ conversationId: `telemetry-${wc.id}` }),
    getDomSummary: async () => ({}), getVisibleDom: async () => ({}), getObservation: async () => ({}),
    captureScreenshot: async () => { throw new Error('trace off must never capture screenshots') }, captureTargetDelta: async () => ({}), ...extra,
  }
}
let id = 999100
type Helper = ReturnType<typeof browserPageHelperFactory>
type FixtureSession = {
  helper: { callHelper: (method: string, args?: unknown[]) => Promise<unknown> }
  performLocatorAction: ReturnType<typeof getBrowserPageSession>['performLocatorAction']
  performLocatorActionOnce: (...args: unknown[]) => Promise<unknown>
  recoverObstructedPrep: (prep: Record<string, unknown>, input: Record<string, unknown>) => Promise<unknown>
}
async function fixture(html: string, run: (f: { dom: JSDOM; doc: Document; wc: WebContents; helper: Helper; session: FixtureSession }) => Promise<void>) {
  const console = new VirtualConsole()
  console.on('jsdomError', () => {})
  const dom = new JSDOM(`<!doctype html>${html}`, { url: 'https://fixture.test/', virtualConsole: console })
  const globals = globalThis as Record<string, unknown>
  const previous = new Map<string, unknown>()
  for (const key of ['window', 'document', 'location', 'CSS', 'Element', 'Node', 'HTMLElement', 'HTMLInputElement', 'HTMLLabelElement', 'HTMLDetailsElement', 'Event', 'InputEvent', 'KeyboardEvent', 'MouseEvent', 'CustomEvent']) {
    previous.set(key, globals[key])
    globals[key] = key === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[key]
  }
  dom.window.Element.prototype.getBoundingClientRect = () => ({ x: 10, y: 10, width: 100, height: 20, top: 10, left: 10, right: 110, bottom: 30, toJSON() {} })
  const doc = dom.window.document
  Object.defineProperty(doc, 'elementFromPoint', { value: () => doc.querySelector('button, input'), configurable: true })
  const wc = Object.assign(new EventEmitter(), { id: ++id, isDestroyed: () => false, getZoomFactor: () => 1, getURL: () => 'https://fixture.test/', getTitle: () => 'Fixture', debugger: Object.assign(new EventEmitter(), { isAttached: () => false }) }) as unknown as WebContents
  const helper = browserPageHelperFactory()
  const session = getBrowserPageSession(wc) as unknown as FixtureSession
  session.helper.callHelper = async (method: string, args: unknown[] = []) => (helper as unknown as Record<string, (...args: unknown[]) => unknown>)[method](...args)
  try { await run({ dom, doc, wc, helper, session }) }
  finally {
    releaseBrowserPageSession(wc)
    dom.window.close()
    for (const [key, value] of previous) globals[key] = value
  }
}


test('production trace-off runtime preserves caught actions and returned script failure', async () => {
  await fixture('<p>hello</p>', async ({ wc }) => {
    const { result, metrics } = await observe(() => runBrowserHarnessCode(options(wc,
      'try { await tab.goto("https://private.test/") } catch {} return 42',
      { gotoUrl: async () => { throw new Error('No element private-selector') } })))
    assert.equal(result.ok, true)
    assert.equal(result.actionTrace, undefined)
    assert.equal(metrics.outcome, 'success')
    assert.equal(metrics.action_attempts, 1)
    assert.equal(metrics.action_failed, 1)
    const failed = await observe(() => runBrowserHarnessCode(options(wc, 'throw new Error("secret-script-error")')))
    assert.equal(failed.result.ok, false)
    assert.equal(failed.metrics.outcome, 'failure')
    assert.equal(failed.metrics.error_category, 'script')
    assert.doesNotMatch(JSON.stringify(failed.events), /secret-script-error/)
    const bug = await observe(() => runBrowserHarnessCode(options(wc, 'await tab.goto("https://fixture.test/")', {
      gotoUrl: async () => { throw new TypeError('private implementation failure') },
    })))
    assert.equal(bug.metrics.error_category, 'unexpected')
    const scriptTypeError = await observe(() => runBrowserHarnessCode(options(wc, 'throw new TypeError("private script failure")')))
    assert.equal(scriptTypeError.metrics.error_category, 'script')
  })
})

test('actual runtime timeout and natural late completion each emit one terminal', async () => {
  await fixture('<p>hello</p>', async ({ wc }) => {
    const timeout = await observe(() => runBrowserHarnessCode(options(wc, 'await new Promise(() => {})', { timeoutMs: 10 })))
    assert.equal(timeout.result.ok, false)
    assert.equal(timeout.metrics.outcome, 'timeout')
    assert.equal(timeout.metrics.error_category, 'timeout')
    assert.equal(timeout.events.length, 2)
    // Nothing from the harness was in flight: the script itself never returned.
    assert.equal(timeout.metrics.timeout_source, 'cell_deadline')
    assert.equal(timeout.metrics.timeout_pending, 'script')
    assert.equal(timeout.metrics.timeout_pending_ms, 0)
    const late = await observe(() => runBrowserHarnessCode(options(wc, 'const until = Date.now() + 40; while (Date.now() < until) {} return 42', { timeoutMs: 10 })))
    assert.equal(late.result.ok, true)
    assert.equal(late.metrics.outcome, 'success')
    assert.equal(late.metrics.late_completion, 'after-deadline')
    assert.equal(late.events.length, 2)
    // The script's own loop outran the deadline; no harness call was in flight.
    assert.equal(late.metrics.timeout_source, 'cell_deadline')
    assert.equal(late.metrics.timeout_pending, 'script')
    const afterAbort = await observe(() => runBrowserHarnessCode(options(wc, 'await tab.goto("https://fixture.test/"); return 42', {
      timeoutMs: 10,
      gotoUrl: async () => {
        const until = Date.now() + 5000
        while (Date.now() < until) {
          try { assertBrowserOperationActive() } catch { return }
          await delay(5)
        }
        throw new Error('Cell abort was not observed')
      },
    })))
    assert.equal(afterAbort.result.ok, true)
    assert.equal(afterAbort.metrics.late_completion, 'after-abort')
    assert.equal(afterAbort.events.length, 2)
    assert.equal(afterAbort.metrics.timeout_source, 'cell_deadline')
    assert.equal(afterAbort.metrics.timeout_pending, 'navigation')
    assert.ok(afterAbort.metrics.timeout_pending_ms! >= 5 && afterAbort.metrics.timeout_pending_ms! < 5000)
    // A timeout the script catches and survives is not a cell deadline.
    const survived = await observe(() => runBrowserHarnessCode(options(wc,
      'try { await tab.goto("https://private.test/") } catch {} return 42',
      { gotoUrl: async () => { throw new Error('tab.goto timed out after 5ms.') } })))
    assert.equal(survived.metrics.outcome, 'success')
    assert.equal(survived.metrics.timeout_source, 'none')
    const operation = await observe(() => runBrowserHarnessCode(options(wc, 'await tab.goto("https://private.test/")',
      { gotoUrl: async () => { throw new Error('tab.goto timed out after 5ms.') } })))
    assert.equal(operation.metrics.outcome, 'timeout')
    assert.equal(operation.metrics.timeout_source, 'navigation')
    assert.equal(operation.metrics.timeout_pending, 'none')
    // Blocking past the deadline and then throwing is still a cell deadline.
    const lateThrow = await observe(() => runBrowserHarnessCode(options(wc, 'const until = Date.now() + 40; while (Date.now() < until) {} throw new Error("boom")', { timeoutMs: 10 })))
    assert.equal(lateThrow.result.ok, false)
    assert.equal(lateThrow.metrics.timeout_source, 'cell_deadline')
    assert.equal(lateThrow.metrics.timeout_pending, 'script')
    assert.doesNotMatch(JSON.stringify([...afterAbort.events, ...operation.events]), /private\.test|fixture\.test/)
  })
})

test('navigation commit is separate from requested readiness success', async () => {
  const wc = new FakeWebContents(1000001, 'https://old.test/')
  const page = new AgentPage({ wc: wc.asWebContents(), cdp: new FakeCdp(), kind: 'borrowed', presentation: 'projected' })
  page.markReady()
  wc.loadUrlImpl = async url => { wc.url = url; wc.emit('did-navigate', {}, url); await new Promise(() => {}) }
  const { metrics } = await observe(async () => {
    await page.goto('https://new.test/', { waitUntil: 'load', timeoutMs: 20 }).catch(() => {})
    return { ok: true }
  })
  assert.equal(metrics.navigation_attempts, 1)
  assert.equal(metrics.navigation_wait_load, 1)
  assert.equal(metrics.navigation_committed, 1)
  assert.equal(metrics.navigation_failed, 1)
  assert.equal(metrics.navigation_succeeded, 0)
})

test('stale AX recovery transports counts without selector/name data', async () => {
  await fixture('<button id="private">Private name</button>', async ({ doc, helper, session }) => {
    const tree = helper.axSnapshot({ mode: 'full' })
    const ref = /- button "Private name" \[ref=(e\d+)\]/.exec(tree.text)![1]
    const button = doc.querySelector('button')!
    button.outerHTML = '<button id="private">Private name</button>'
    const recovered = await observe(async () => session.performLocatorAction({ kind: 'ref', value: ref }, 'count'))
    assert.equal(recovered.metrics.ax_recovery_attempts, 1)
    assert.equal(recovered.metrics.ax_recovery_succeeded, 1)
    doc.querySelector('button')!.outerHTML = '<button id="different">Private name</button>'
    const rejected = await observe(async () => session.performLocatorAction({ kind: 'ref', value: ref }, 'count'))
    assert.equal(rejected.metrics.ax_recovery_attempts, 1)
    assert.equal(rejected.metrics.ax_recovery_rejected, 1)
    assert.equal(rejected.metrics.ax_recovery_succeeded, 0)
    assert.doesNotMatch(JSON.stringify([...recovered.events, ...rejected.events]), /Private name|different|private/)
  })
})

test('overlay recovery success requires a clear postcondition, including thrown retries', async () => {
  await fixture('<button>Go</button>', async ({ session }) => {
    for (const mode of ['clear', 'blocked', 'throw']) {
      const prep = { ok: false, hitTarget: { recovery: { kind: 'dismiss', cssPath: '#close' } } }
      session.performLocatorActionOnce = async () => ({ ok: true })
      const { metrics } = await observe(async () => {
        await session.recoverObstructedPrep(prep, {
          descriptor: { kind: 'css', value: '#go' }, payload: {}, prepAction: 'clickPrep', deadline: Date.now(), settleBudget: 1,
          rawHelper: async () => ({ ok: true }),
          runHelper: async () => { if (mode === 'throw') throw new Error('transport'); return mode === 'clear' ? { ok: true } : prep },
        }).catch(() => {})
        return { ok: true }
      })
      assert.equal(metrics.overlay_recovery_attempts, 1)
      assert.equal(metrics.overlay_recovery_succeeded, mode === 'clear' ? 1 : 0)
      assert.equal(metrics.overlay_recovery_failed, mode === 'clear' ? 0 : 1)
    }
  })
})
