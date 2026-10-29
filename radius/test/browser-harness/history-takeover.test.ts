import assert from 'node:assert/strict'
import test from 'node:test'
import type { WebContents } from 'electron'
import { createBrowserRunHistoryFacade } from '../../src/main/features/browser-harness/user-runtime/facades/history'
import { withBrowserCursorActivity } from '../../src/main/features/browser-harness/cursor/activity-scope'
import {
  assertBrowserHarnessControlLeaseActive,
  createBrowserHarnessControlLease,
  releaseBrowserHarnessControlLease,
  takeOverBrowserHarnessControlLease,
} from '../../src/main/features/browser-harness/rpc/browser-harness-control-lease'

for (const modern of [false, true]) {
  for (const method of ['reload', 'goBack', 'goForward'] as const) {
    test(`${method} ${modern ? 'modern' : 'legacy'} history rejects takeover while a cell waits`, async () => {
      const calls: string[] = []
      const history = { canGoBack: () => true, canGoForward: () => true,
        goBack: () => { calls.push('goBack') }, goForward: () => { calls.push('goForward') } }
      const wc = { id: 1, getURL: () => 'https://example.test', getTitle: () => 'Page',
        reload: () => { calls.push('reload') }, ...(modern ? { navigationHistory: history } : history) }
      const facade = createBrowserRunHistoryFacade(wc as unknown as WebContents, async () => {})
      const lease = createBrowserHarnessControlLease({ requestId: `history-${modern}-${method}`, turnId: 'turn' })
      try {
        await withBrowserCursorActivity(() => {}, async () => {
          await facade[method]()
          assert.deepEqual(calls, [method], 'active lease still permits navigation')
          calls.length = 0
          let resume!: () => void
          const paused = new Promise<void>(resolve => { resume = resolve })
          const continuation = (async () => { await paused; await facade[method]() })()
          takeOverBrowserHarnessControlLease(lease)
          resume()
          await assert.rejects(continuation, /user took control/)
          assert.deepEqual(calls, [], 'the paused cell cannot touch WebContents after takeover')
        }, () => assertBrowserHarnessControlLeaseActive(lease, 'browser_run'))
      } finally { releaseBrowserHarnessControlLease(lease) }
    })
  }
}
