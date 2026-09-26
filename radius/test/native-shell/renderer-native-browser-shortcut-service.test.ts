import assert from 'node:assert/strict'
import test from 'node:test'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import { RendererBrowserShortcutRegistry } from '../../src/renderer/lib/shortcuts/renderer-browser-shortcut-registry.ts'
import { RendererNativeBrowserShortcutService } from '../../src/renderer/lib/shortcuts/renderer-native-browser-shortcut-service.ts'

test('native browser shortcuts resolve the latest exact tab target outside React', async () => {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: Array<{ action: string; value?: unknown }> = []
  let activeTabId: number | null = 7
  const snapshot = {
    get activeTabId() { return activeTabId },
    tabSlots: [],
    addTab: async (url?: string) => {
      calls.push({ action: 'add-tab', value: url })
      return 10
    },
    goBack: (options?: { tabId?: number | null }) => {
      calls.push({ action: 'back', value: options?.tabId })
    },
    goForward: (options?: { tabId?: number | null }) => {
      calls.push({ action: 'forward', value: options?.tabId })
    },
    reload: (options?: { bypassCache?: boolean; tabId?: number | null }) => {
      calls.push({ action: options?.bypassCache ? 'reload-bypass' : 'reload', value: options?.tabId })
    },
    restoreLastRecentlyClosedEntry: async () => {
      calls.push({ action: 'reopen' })
      return true
    },
  } as NativeBrowserShellTabsSourceSnapshot
  const findCommands: string[] = []
  const focusedTabIds: number[] = []
  const chatCommands: string[] = []
  let chatMode: 'closed' | 'docked' = 'closed'
  const failures: string[] = []
  const service = new RendererNativeBrowserShortcutService(
    registry,
    { runCommand: (command) => { findCommands.push(command) } },
    { requestFocus: (tabId) => {
      focusedTabIds.push(tabId)
      return { id: 1, targetTabId: tabId }
    } },
    {
      close: () => {
        chatCommands.push('close')
        chatMode = 'closed'
        return true
      },
      getSnapshot: () => ({ mode: chatMode }),
      openDocked: (_seedPrompt, tabId) => {
        chatCommands.push(`open:${tabId}`)
        chatMode = 'docked'
        return null
      },
    },
    { reportFailure: (operation) => { failures.push(operation) } },
  )

  service.update({ getSnapshot: () => snapshot })
  registry.get('nav.back')?.()
  registry.get('nav.forward')?.()
  registry.get('tabs.reload')?.()
  registry.get('tabs.reload-bypass-cache')?.()
  registry.get('address-bar.focus')?.()
  registry.get('page.find')?.()
  registry.get('page.find-next')?.()
  registry.get('page.find-prev')?.()
  registry.get('chat.toggle-side-panel')?.()
  registry.get('chat.toggle-side-panel')?.()
  registry.get('history.open')?.()
  registry.get('tabs.reopen-closed')?.()
  await Promise.resolve()

  assert.deepEqual(calls, [
    { action: 'back', value: 7 },
    { action: 'forward', value: 7 },
    { action: 'reload', value: 7 },
    { action: 'reload-bypass', value: 7 },
    { action: 'add-tab', value: 'chrome://history' },
    { action: 'reopen' },
  ])
  assert.deepEqual(focusedTabIds, [7])
  assert.deepEqual(findCommands, ['open', 'next', 'previous'])
  assert.deepEqual(chatCommands, ['open:7', 'close'])
  assert.deepEqual(failures, [])

  activeTabId = null
  registry.get('nav.back')?.()
  registry.get('tabs.reload')?.()
  registry.get('address-bar.focus')?.()
  assert.equal(calls.length, 6)
  assert.deepEqual(focusedTabIds, [7])

  service.stop()
  assert.equal(registry.get('nav.back'), undefined)
  assert.equal(registry.get('chat.toggle-side-panel'), undefined)
  assert.equal(registry.get('page.find'), undefined)
  assert.equal(registry.get('tabs.reopen-closed'), undefined)
})

test('native browser shortcut service retargets without re-registering handlers', () => {
  const registry = new RendererBrowserShortcutRegistry()
  const calls: number[] = []
  const makeSource = (tabId: number) => ({
    getSnapshot: () => ({
      activeTabId: tabId,
      goBack: (options?: { tabId?: number | null }) => {
        calls.push(options?.tabId ?? -1)
      },
    } as NativeBrowserShellTabsSourceSnapshot),
  })
  const service = new RendererNativeBrowserShortcutService(
    registry,
    { runCommand: () => {} },
    { requestFocus: (tabId) => ({ id: 1, targetTabId: tabId }) },
    {
      close: () => false,
      getSnapshot: () => ({ mode: 'closed' as const }),
      openDocked: () => null,
    },
    { reportFailure: () => {} },
  )

  service.update(makeSource(2))
  registry.get('nav.back')?.()
  service.update(makeSource(9))
  registry.get('nav.back')?.()

  assert.deepEqual(calls, [2, 9])
})
