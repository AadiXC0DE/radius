import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { BrowserShellPagePopupCompletedEvent } from '../../src/shared/tabs/page-popup.ts'
import {
  RendererPagePopupFocusService,
} from '../../src/renderer/features/tabs/runtime/renderer-page-popup-focus-service.ts'

test('page-popup focus service activates only a live authoritative source tab', async () => {
  let listener: ((event: BrowserShellPagePopupCompletedEvent) => void) | null = null
  let releaseCount = 0
  const activated: number[] = []
  let tabs = [{ tabId: 7 }]
  const source = {
    getSnapshot: () => ({
      tabs,
      setActiveTab: async (tabId: number) => { activated.push(tabId) },
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
  }
  const service = new RendererPagePopupFocusService({
    available: () => true,
    subscribe: (next) => {
      listener = next
      return () => {
        releaseCount += 1
        listener = null
      }
    },
    warn: () => {},
  })
  const owner = {}
  service.bind(owner, source)
  listener?.({ completionTarget: 'done', popupWindowId: 2, sourceTabId: 7, url: 'https://done/' })
  listener?.({ completionTarget: 'done', popupWindowId: 2, sourceTabId: 8, url: 'https://done/' })
  await Promise.resolve()
  assert.deepEqual(activated, [7])

  tabs = []
  listener?.({ completionTarget: 'done', popupWindowId: 2, sourceTabId: 7, url: 'https://done/' })
  await Promise.resolve()
  assert.deepEqual(activated, [7])
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(releaseCount, 1)
})

test('page-popup focus service suppresses stale-owner activation failures', async () => {
  let listener: ((event: BrowserShellPagePopupCompletedEvent) => void) | null = null
  let rejectActivation: ((error: Error) => void) | null = null
  const warnings: unknown[] = []
  const source = {
    getSnapshot: () => ({
      tabs: [{ tabId: 7 }],
      setActiveTab: () => new Promise<void>((_resolve, reject) => { rejectActivation = reject }),
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
  }
  const service = new RendererPagePopupFocusService({
    available: () => true,
    subscribe: (next) => {
      listener = next
      return () => { listener = null }
    },
    warn: (...args) => { warnings.push(args) },
  })
  const owner = {}
  service.bind(owner, source)
  listener?.({ completionTarget: 'done', popupWindowId: 2, sourceTabId: 7, url: 'https://done/' })
  service.release(owner)
  rejectActivation?.(new Error('stale'))
  await Promise.resolve()
  assert.deepEqual(warnings, [])
})
