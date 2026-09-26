import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererTerminalToolbarRegistry,
  RendererTerminalToolbarService,
  type RendererTerminalToolbarHost,
} from '../../src/renderer/features/terminal/renderer-terminal-toolbar-service.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'

function webContents(
  value: Record<string, unknown>,
): WebContentsHandle {
  return value as unknown as WebContentsHandle
}

test('projects terminal eligibility only for the active Radius chat surface', () => {
  const service = new RendererTerminalToolbarService({ dispatchWindowEvent: () => {} })

  service.updateTarget({
    tabId: 11,
    url: 'https://example.com',
    webContents: webContents({ id: 11 }),
  })
  assert.deepEqual(service.getSnapshot(), {
    enabled: false,
    revision: 1,
    tabId: null,
    visible: false,
  })

  service.updateTarget({
    tabId: 12,
    url: 'radius://chat/?id=conversation-1',
    webContents: webContents({ id: 12 }),
  })
  assert.deepEqual(service.getSnapshot(), {
    enabled: true,
    revision: 2,
    tabId: 12,
    visible: true,
  })

  service.updateTarget({
    tabId: 13,
    url: 'radius://chat/?id=conversation-3',
    webContents: null,
  })
  assert.deepEqual(service.getSnapshot(), {
    enabled: false,
    revision: 3,
    tabId: 13,
    visible: true,
  })

  service.updateTarget({
    tabId: 14,
    url: 'radius://chat/?id=conversation-4',
    webContents: webContents({ id: 14, isDestroyed: true }),
  })
  assert.deepEqual(service.getSnapshot(), {
    enabled: false,
    revision: 4,
    tabId: 14,
    visible: true,
  })
})

test('prefers the direct internal-page bridge and preserves focusIfOpen', () => {
  const posted: unknown[] = []
  const fallbackEvents: unknown[] = []
  const service = new RendererTerminalToolbarService({
    dispatchWindowEvent: (...args) => fallbackEvents.push(args),
  })
  service.updateTarget({
    tabId: 21,
    url: 'radius://chat/?id=conversation-2',
    webContents: webContents({
      id: 21,
      sendToInternalPage: (...args: unknown[]) => posted.push(args),
    }),
  })

  assert.equal(service.toggle(21, { focusIfOpen: true }), true)
  assert.deepEqual(posted, [['newtab:toggle-terminal', { focusIfOpen: true }]])
  assert.deepEqual(fallbackEvents, [])
})

test('uses the targeted compatibility event when no direct bridge is exposed', () => {
  const events: Array<{ name: string; detail: Record<string, unknown> }> = []
  const host: RendererTerminalToolbarHost = {
    dispatchWindowEvent: (name, detail) => events.push({ name, detail }),
  }
  const service = new RendererTerminalToolbarService(host)
  service.updateTarget({
    tabId: 31,
    url: 'radius://chat/',
    webContents: webContents({ id: 31 }),
  })

  assert.equal(service.toggle(31), true)
  assert.deepEqual(events, [{
    name: 'browser-shell:project-terminal-toggle',
    detail: {
      browserTabId: 31,
      focusIfOpen: false,
    },
  }])
})

test('rejects stale identities after target replacement or release', () => {
  const posted: number[] = []
  const service = new RendererTerminalToolbarService({ dispatchWindowEvent: () => {} })
  service.updateTarget({
    tabId: 41,
    url: 'radius://chat/?id=old',
    webContents: webContents({
      id: 41,
      sendToInternalPage: () => posted.push(41),
    }),
  })
  service.updateTarget({
    tabId: 42,
    url: 'radius://chat/?id=new',
    webContents: webContents({
      id: 42,
      sendToInternalPage: () => posted.push(42),
    }),
  })

  assert.equal(service.toggle(41), false)
  assert.equal(service.toggle(42), true)
  service.releaseTarget()
  assert.equal(service.toggle(42), false)
  assert.deepEqual(posted, [42])
})

test('registry preserves inactive split eligibility and toggles the exact WebContents', () => {
  const posted: number[] = []
  const registry = new RendererTerminalToolbarRegistry(() => (
    new RendererTerminalToolbarService({ dispatchWindowEvent: () => {} })
  ))
  registry.updateTargets([
    {
      tabId: 51,
      url: 'radius://chat/?id=left',
      webContents: webContents({
        id: 51,
        sendToInternalPage: () => posted.push(51),
      }),
    },
    {
      tabId: 52,
      url: 'radius://chat/?id=right',
      webContents: webContents({
        id: 52,
        sendToInternalPage: () => posted.push(52),
      }),
    },
  ], 52)

  assert.equal(registry.getSnapshot().tabId, 52)
  assert.equal(registry.getSnapshotForTab(51).visible, true)
  assert.equal(registry.toggle(51), true)
  assert.deepEqual(posted, [51])

  registry.updateTargets([{
    tabId: 52,
    url: 'radius://chat/?id=right',
    webContents: webContents({ id: 52 }),
  }], 52)
  assert.equal(registry.getSnapshotForTab(51).visible, false)
  assert.equal(registry.toggle(51), false)
})
