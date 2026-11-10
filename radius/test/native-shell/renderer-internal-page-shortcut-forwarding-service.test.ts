import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import { RADIUS_CORE_SURFACES, buildRadiusCoreExtensionSurfaceUrl } from '../../src/shared/radius-core-surfaces'
import { BROWSER_SHORTCUT_TRIGGER_CHANNEL } from '../../src/shared/shortcuts/contracts'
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
    [3, { id: 3, isDestroyed: false, url: 'radius://chat/?id=two' }],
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
  listener?.({ detail: { id: 'chat.copy-branch', targetTabId: 1 } } as unknown as Event)
  assert.equal(posted.length, 1, 'an event for the previous tab must not reach the newly active page')
  listener?.({ detail: { id: 'chat.copy-branch', targetTabId: 3, dispatchedAtEpochMs: 123 } } as unknown as Event)
  assert.equal(posted[1]?.id, 3)
  assert.deepEqual(posted[1], {
    id: 3,
    channel: BROWSER_SHORTCUT_TRIGGER_CHANNEL,
    payload: { id: 'chat.copy-branch', dispatchedAtEpochMs: 123 },
  }, 'the page transport receives an event already scoped by the host')
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(listener, null)
})

test('internal-page shortcut forwarding targets only surfaces with a receiver grant', () => {
  for (const surface of RADIUS_CORE_SURFACES) {
    for (const url of [`radius://${surface.name}/`, buildRadiusCoreExtensionSurfaceUrl(surface.name)]) {
      assert.equal(shouldForwardShortcutToWebContents({ url } as never), surface.name === 'chat', url)
    }
  }
  for (const url of ['https://example.com/', 'radius://unknown/', 'radius://chat/not-a-surface',
    'chrome-extension://another-extension/pages/chat/index.html']) {
    assert.equal(shouldForwardShortcutToWebContents({ url } as never), false, url)
  }
  assert.equal(shouldForwardShortcutToWebContents(null), false)
})
