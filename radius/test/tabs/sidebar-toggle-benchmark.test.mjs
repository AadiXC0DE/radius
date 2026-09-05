import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { JSDOM } from 'jsdom'

import { runHostSidebarToggleBenchmark } from '../../scripts/lib/sidebar-toggle-benchmark.mjs'

for (const remount of [false, true]) {
  test(`sidebar benchmark ${remount ? 'rejects remounts' : 'records toggles'} and restores its overrides`, async () => {
    const dom = new JSDOM('<aside class="tabs-sidebar" data-collapsed="false"><div class="tabs-sidebar__scroll-area"><button data-tab-id="1">Tab</button></div></aside>')
    const sidebar = dom.window.document.querySelector('aside')
    sidebar.style.setProperty('--tabs-sidebar-expanded-width', '240px')
    sidebar.style.setProperty('--tabs-sidebar-toggle-duration', '180ms', 'important')
    const scrollArea = sidebar.querySelector('.tabs-sidebar__scroll-area')
    Object.defineProperties(scrollArea, { scrollHeight: { value: 1000 }, clientHeight: { value: 200 } })
    scrollArea.scrollTop = 20
    sidebar.getBoundingClientRect = () => ({ width: sidebar.dataset.collapsed === 'true' ? 0 : 240 })
    let now = 0
    let commands = 0
    Object.assign(dom.window, {
      __browserShellBenchmarkDiagnosticsEnabled: false,
      __browserShellBenchmarkProfilerEnabled: false,
      __browserShellBenchmark: {
        clearDiagnostics() {},
        diagnostics: () => ({ events: [] }),
        snapshot: () => [{ tabId: 1 }],
      },
      browserShell: {
        runBrowserShortcut: async (id, options) => {
          assert.equal(id, 'sidebar.toggle')
          assert.equal(options.source, 'keyboard')
          sidebar.dataset.collapsed = String(sidebar.dataset.collapsed !== 'true')
          commands += 1
          if (remount) sidebar.querySelector('button')?.remove()
        },
      },
      requestAnimationFrame: (callback) => { now += 16; callback(now) },
    })
    const hostClient = {
      evaluate: async (source, options) => {
        assert.equal(options.awaitPromise, true)
        return runInNewContext(source, {
          window: dom.window,
          document: dom.window.document,
          performance: { now: () => now },
        })
      },
    }
    try {
      const result = runHostSidebarToggleBenchmark(hostClient, { sidebarToggleCount: 3, sidebarToggleDurationMs: 0, sidebarScrollFraction: 0.5 })
      if (remount) await assert.rejects(result, /remounted tab rows/)
      else {
        const report = await result
        assert.equal(report.samples.length, 3)
        assert.equal(report.samples[0].commandToFirstResizeMs, 16)
        assert.equal(report.mountedRowCount, 1)
        assert.equal(report.tabCount, 1)
        assert.equal(report.measuredScrollTop, 400)
        assert.deepEqual(Array.from(report.samples[0].frameGapsMs), [16])
        assert.equal(commands, 4)
      }
      assert.equal(sidebar.dataset.collapsed, 'false')
      assert.equal(scrollArea.scrollTop, 20)
      assert.equal(sidebar.style.getPropertyValue('--tabs-sidebar-toggle-duration'), '180ms')
      assert.equal(sidebar.style.getPropertyPriority('--tabs-sidebar-toggle-duration'), 'important')
      assert.equal(dom.window.__browserShellBenchmarkDiagnosticsEnabled, false)
      assert.equal(dom.window.__browserShellBenchmarkProfilerEnabled, false)
    } finally {
      dom.window.close()
    }
  })
}
