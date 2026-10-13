import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererInternalPageShortcutForwardingService,
  shouldForwardShortcutToWebContents,
} from '../../src/renderer/features/tabs/runtime/renderer-internal-page-shortcut-forwarding-service.ts'

test('internal-page shortcut forwarding targets the latest authoritative active tab', () => {
  let listener: EventListener | null = null
  let activeTabId = 1
  const handles = new Map([
    [1, { id: 1, isDestroyed: false, url: 'radius://chat/?id=one' }],
    [2, { id: 2, isDestroyed: false, url: 'https://example.com/' }],
    [3, { id: 3, isDestroyed: false, url: 'radius://newtab/' }],
  ])
  const source = {
    getSnapshot: () => ({
      activeTabId,
      tabs: [...handles.values()].map((handle) => ({
        tabId: handle.id,
        active: handle.id === activeTabId,
      })),
      getWebContentsById: (tabId: number) => handles.get(tabId) ?? null,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
  }
  const posted: Array<{ id: number; channel: string; payload: unknown }> = []
  const service = new RendererInternalPageShortcutForwardingService({
    add: (next) => { listener = next },
    available: () => true,
    remove: (current) => {
      if (listener === current) listener = null
    },
  }, (webContents, channel, payload) => {
    posted.push({ id: webContents.id, channel, payload })
  })
  const owner = {}
  service.bind(owner, source)
  listener?.({ detail: { id: 'tabs.new' } } as unknown as Event)
  assert.equal(posted[0]?.id, 1)

  activeTabId = 2
  listener?.({ detail: { id: 'tabs.close' } } as unknown as Event)
  assert.equal(posted.length, 1, 'ordinary web pages must not receive shell shortcut messages')

  activeTabId = 3
  listener?.({ detail: { id: 'tabs.close' } } as unknown as Event)
  assert.equal(posted[1]?.id, 3)
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(listener, null)
})

test('internal-page shortcut forwarding recognizes Radius and Radius Core surfaces only', () => {
  assert.equal(shouldForwardShortcutToWebContents({ url: 'radius://newtab/' } as never), true)
  assert.equal(shouldForwardShortcutToWebContents({ url: 'radius://chat/?id=1' } as never), true)
  assert.equal(shouldForwardShortcutToWebContents({ url: 'https://example.com/' } as never), false)
  assert.equal(shouldForwardShortcutToWebContents(null), false)
})
