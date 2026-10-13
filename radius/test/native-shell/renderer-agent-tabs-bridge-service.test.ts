import assert from 'node:assert/strict'
import test from 'node:test'

import type { AgentTabsCommand } from '../../src/shared/tabs/agent-tabs.ts'
import { AgentTabsOwnershipStore } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-ownership-store.ts'
import type { AgentTabsRuntime } from '../../src/renderer/features/tabs/agent-tabs/agent-tabs-renderer-service.ts'
import {
  RendererAgentTabsBridgeService,
} from '../../src/renderer/features/tabs/agent-tabs/renderer-agent-tabs-bridge-service.ts'

function tab(tabId: number) {
  return {
    tabId,
    webContentsId: tabId,
    browserTabId: tabId,
    browserWindowId: 1,
    title: `Tab ${tabId}`,
    url: `https://example.com/${tabId}`,
    active: tabId === 1,
    pinned: false,
    groupId: -1,
    favicons: [],
    mediaCapture: {},
  } as AgentTabsRuntime['browser']['tabs'][number]
}

function runtime(
  tabs: AgentTabsRuntime['browser']['tabs'],
  subscribePopupOpened: AgentTabsRuntime['subscribePopupOpened'],
): AgentTabsRuntime {
  return {
    browser: { tabs },
    tabGroups: [],
    createTab: async () => null,
    closeTab: async () => {},
    switchTab: async () => {},
    getWebContentsById: () => null,
    materializeTab: async () => null,
    createGroupWithTab: () => null,
    addTabToGroup: () => {},
    setTabPinned: () => {},
    subscribePopupOpened,
  }
}

test('agent-tabs bridge keeps one subscription and reads the latest committed runtime', async () => {
  let commandHandler: ((command: AgentTabsCommand) => unknown) | null = null
  let commandSubscriptions = 0
  let commandReleases = 0
  let popupSubscriptions = 0
  let popupReleases = 0
  const subscribePopupOpened: AgentTabsRuntime['subscribePopupOpened'] = () => {
    popupSubscriptions += 1
    return () => { popupReleases += 1 }
  }
  const service = new RendererAgentTabsBridgeService({
    available: () => true,
    subscribe: (handler) => {
      commandSubscriptions += 1
      commandHandler = handler
      return () => { commandReleases += 1 }
    },
  }, new AgentTabsOwnershipStore())
  const owner = {}
  service.bind(owner, runtime([tab(1)], subscribePopupOpened))
  const first = await commandHandler?.({ kind: 'list', requestId: 'list-1' } as AgentTabsCommand)
  assert.deepEqual(
    (first as { tabs?: Array<{ tabId: string }> }).tabs?.map((entry) => entry.tabId),
    ['1'],
  )

  service.bind(owner, runtime([tab(2)], subscribePopupOpened))
  const second = await commandHandler?.({ kind: 'list', requestId: 'list-2' } as AgentTabsCommand)
  assert.deepEqual(
    (second as { tabs?: Array<{ tabId: string }> }).tabs?.map((entry) => entry.tabId),
    ['2'],
  )
  assert.equal(commandSubscriptions, 1)
  assert.equal(popupSubscriptions, 1)

  const staleHandler = commandHandler
  assert.equal(service.release({}), false)
  assert.equal(service.release(owner), true)
  assert.equal(commandReleases, 1)
  assert.equal(popupReleases, 1)
  assert.deepEqual(await staleHandler?.({ kind: 'list', requestId: 'stale' } as AgentTabsCommand), {
    ok: false,
    requestId: 'stale',
    error: 'Agent Tabs runtime is unavailable.',
  })
})

test('agent-tabs bridge replaces popup ownership only for the current owner', () => {
  const ownership = new AgentTabsOwnershipStore()
  ownership.set(1, { ownership: 'borrowed' })
  let popupHandler: ((event: { sourceTabId: number; tabId: number; url: string; disposition: string }) => void) | null = null
  const tabs = [tab(1), tab(2)]
  const service = new RendererAgentTabsBridgeService({
    available: () => true,
    subscribe: () => () => {},
  }, ownership)
  const owner = {}
  service.bind(owner, runtime(tabs, (listener) => {
    popupHandler = listener
    return () => { popupHandler = null }
  }))
  popupHandler?.({ sourceTabId: 1, tabId: 2, url: tabs[1]?.url ?? '', disposition: 'new-window' })
  assert.equal(ownership.ownership(2), 'borrowed')
  service.release(owner)
  assert.equal(popupHandler, null)
})
