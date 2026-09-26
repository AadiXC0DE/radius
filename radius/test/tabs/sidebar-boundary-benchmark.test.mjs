import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { JSDOM } from 'jsdom'

import { installSidebarResizeWorkload, measureSidebarBurst, prepareSidebarResidentPages, sidebarBoundaryFailures } from '../../scripts/lib/sidebar-boundary-benchmark.mjs'

test('boundary diagnostic failures become benchmark failures without explicit budgets', () => {
  assert.deepEqual(sidebarBoundaryFailures({}), [])
  const failures = sidebarBoundaryFailures({ mode: 'off', iteration: 1, hostSidebarBoundary: { failures: [
    { label: 'grid-120', pages: [{ tabId: 1, error: 'diagnostic timeout' }] },
    { mode: 'titles', error: 'CDP deadline exceeded' },
  ] } })
  assert.equal(failures.length, 2)
  assert.equal(failures[0].message, 'tab 1: diagnostic timeout')
  assert.equal(failures[1].name, 'sidebarBoundary.titles')
  assert.equal(failures[1].actual, 1)
  assert.equal(failures[1].max, 0)
})

for (const readyCount of [1, 2]) {
  test(`resident setup ${readyCount === 2 ? 'verifies' : 'rejects missing'} page renderers`, async () => {
    const hostClient = {
      evaluate: async (source) => {
        if (source === 'window.__browserShellBenchmark.snapshot()') return [{ tabId: 1, active: true, url: 'http://127.0.0.1/active' }, { tabId: 2, active: false, url: 'http://127.0.0.1/tab/1' }]
        if (source === 'window.__browserShellBenchmark.lifecycleSnapshot()') return Array.from({ length: readyCount }, (_, index) => ({ tabId: index + 1, surfaceDiagnostics: { primaryMainFrameProcess: { ready: true } } }))
        if (source.startsWith('(async () =>')) {
          assert.ok(source.includes('setAutoDiscardable(false)'))
          assert.ok(source.includes("proof.readyState === 'complete'"))
          return { fixture: true, readyState: 'complete' }
        }
        return undefined
      },
    }
    if (readyCount === 1) await assert.rejects(prepareSidebarResidentPages(hostClient, 2), /Expected 2 resident pages, verified 1/)
    else assert.equal((await prepareSidebarResidentPages(hostClient, 2)).proofs.length, 2)
  })
}

test('resize workload is fixture-only and restores page content', () => {
  const dom = new JSDOM('<title>Fixture</title><input id="typing-target"><div class="rows">Original rows</div>', { url: 'http://127.0.0.1/active' })
  let cancelled = false
  dom.window.requestAnimationFrame = () => 1
  dom.window.cancelAnimationFrame = () => { cancelled = true }
  const context = { window: dom.window, document: dom.window.document, location: dom.window.location, performance: { now: () => 1 } }
  try {
    const setup = runInNewContext(`(${installSidebarResizeWorkload.toString()})({ mode: 'grid' })`, context)
    assert.ok(setup.nodeCount > 12000)
    dom.window.dispatchEvent(new dom.window.Event('resize'))
    assert.equal(dom.window.__sidebarBoundaryWorkload.state.resizeEvents.length, 1)
    dom.window.__sidebarBoundaryWorkload.stop()
    assert.equal(dom.window.document.querySelector('.rows').textContent, 'Original rows')
    assert.equal(dom.window.document.title, 'Fixture')
    assert.equal(dom.window.__sidebarBoundaryWorkload, undefined)
    assert.equal(cancelled, true)
    dom.reconfigure({ url: 'https://example.com' })
    assert.throws(() => runInNewContext(`(${installSidebarResizeWorkload.toString()})({ mode: 'grid' })`, context), /isolated deterministic fixture/)
  } finally {
    dom.window.close()
  }
})

for (const lostCommand of [false, true]) {
  test(`burst benchmark ${lostCommand ? 'rejects lost commands' : 'checks odd parity and restores visibility'}`, async () => {
    const dom = new JSDOM('<aside class="tabs-sidebar" data-collapsed="false"><button data-tab-id="1">Tab</button></aside>')
    const sidebar = dom.window.document.querySelector('aside')
    sidebar.style.setProperty('--tabs-sidebar-expanded-width', '240px')
    sidebar.getBoundingClientRect = () => ({ width: sidebar.dataset.collapsed === 'true' ? 0 : 240 })
    let now = 0
    let commands = 0
    dom.window.requestAnimationFrame = (callback) => globalThis.setTimeout(() => { now += 100; callback(now) }, 1)
    dom.window.cancelAnimationFrame = globalThis.clearTimeout
    dom.window.browserShell = {
      runBrowserShortcut: async () => {
        commands += 1
        if (!lostCommand) sidebar.dataset.collapsed = String(sidebar.dataset.collapsed !== 'true')
      },
    }
    try {
      const result = runInNewContext(`(${measureSidebarBurst.toString()})({ count: 5, intervalMs: 0 })`, { window: dom.window, document: dom.window.document, performance: { now: () => now } })
      if (lostCommand) await assert.rejects(result, /lost toggle parity/)
      else {
        const report = await result
        assert.equal(report.finalCollapsed, true)
        assert.equal(report.commands.length, 5)
        assert.equal(commands, 6)
        assert.equal(sidebar.dataset.collapsed, 'false')
      }
    } finally {
      dom.window.close()
    }
  })
}
