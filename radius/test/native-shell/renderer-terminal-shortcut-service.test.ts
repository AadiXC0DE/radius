import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabsSource,
  type NativeBrowserShellTabsSourceSnapshot,
} from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import {
  RendererTerminalShortcutService,
} from '../../src/renderer/features/tabs/runtime/renderer-terminal-shortcut-service.ts'
import { TERMINAL_INTERRUPT_COMMAND_EVENT } from '../../src/renderer/features/terminal/terminal-tab-command-store.ts'
import type { WebContentsHandle } from '../../src/renderer/features/tabs/runtime/tab-manager.ts'
import { buildRadiusCoreTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls.ts'

type TestWebContents = WebContentsHandle & {
  internalPages: {
    postMessage: (channel: string) => void
    send: (channel: string) => void
  }
  sendToInternalPage: (channel: string) => void
}

function handle(id: number, url: string, messages: string[]): TestWebContents {
  return {
    id,
    isDestroyed: false,
    url,
    sendToInternalPage: (channel) => messages.push(`direct:${id}:${channel}`),
    internalPages: {
      postMessage: (channel) => messages.push(`post:${id}:${channel}`),
      send: (channel) => messages.push(`send:${id}:${channel}`),
    },
  } as unknown as TestWebContents
}

function sourceSnapshot(
  activeTabId: number | null,
  handles: readonly TestWebContents[],
): NativeBrowserShellTabsSourceSnapshot {
  return {
    workspaceRevision: 1,
    nativeRevision: 1,
    nativeLayoutRevision: 1,
    tabs: handles.map((candidate) => ({ tabId: candidate.id })),
    tabGroups: [],
    tabGroupSections: [],
    tabSlots: [],
    splitLayout: { slots: [], activeSlotId: null, focusedCellId: null },
    activeTabId,
    ready: true,
    getWebContentsById: (tabId: number) => (
      handles.find((candidate) => candidate.id === tabId) ?? null
    ),
  } as unknown as NativeBrowserShellTabsSourceSnapshot
}

test('terminal shortcut service follows authoritative active identity and forwards commands', () => {
  const messages: string[] = []
  const page = handle(1, 'https://example.test/', messages)
  const terminal = handle(2, buildRadiusCoreTerminalPopoutPageUrl({
    scopeId: 'scope-2',
    conversationId: 'conversation-2',
    terminalInstanceId: 'terminal-2',
    allowHomeDirectory: true,
  }), messages)
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(1, [page, terminal]))
  const focusReports: boolean[] = []
  const listeners = new Map<string, EventListener>()
  const service = new RendererTerminalShortcutService({
    eventTarget: () => ({
      addEventListener: (type, listener) => listeners.set(type, listener),
      removeEventListener: (type, listener) => {
        if (listeners.get(type) === listener) listeners.delete(type)
      },
    }),
    reportFocus: (focused) => focusReports.push(focused),
  })
  const owner = {}
  service.bind(owner, source)
  assert.deepEqual(focusReports, [false])

  service.setFocused(1, true)
  assert.deepEqual(focusReports, [false, true])
  assert.equal(service.runFocused('new-tab'), true)
  assert.deepEqual(messages, [
    'direct:1:terminal:new-tab',
  ])

  source.publish(sourceSnapshot(2, [page, terminal]))
  service.setFocused(2, true)
  assert.equal(service.runFocused('close-tab'), false, 'full terminal tabs close through the native browser model')
  assert.equal(service.runFocused('new-tab'), false, 'Cmd+T must open the browser picker')
  assert.equal(focusReports.at(-1), false, 'the main shortcut fast path must not wait on a page relay')
  assert.deepEqual(messages, ['direct:1:terminal:new-tab'])

  listeners.get(TERMINAL_INTERRUPT_COMMAND_EVENT)?.({
    detail: { browserTabId: 1 },
  } as unknown as Event)
  assert.deepEqual(messages.slice(-1), [
    'direct:1:terminal:interrupt-command',
  ])

  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(listeners.size, 0)
  assert.equal(focusReports.at(-1), false)
})

test('terminal shortcut service clears stale focus when a tab disappears', () => {
  const messages: string[] = []
  const page = handle(7, 'https://example.test/', messages)
  const source = new NativeBrowserShellTabsSource(sourceSnapshot(7, [page]))
  const focusReports: boolean[] = []
  const service = new RendererTerminalShortcutService({
    eventTarget: () => null,
    reportFocus: (focused) => focusReports.push(focused),
  })
  const owner = {}
  service.bind(owner, source)
  service.setFocused(7, true)
  source.publish(sourceSnapshot(null, []))
  source.publish(sourceSnapshot(7, [page]))

  assert.equal(service.runFocused('new-tab'), false)
  assert.deepEqual(focusReports, [false, true, false])
  assert.equal(service.release(owner), true)
})
