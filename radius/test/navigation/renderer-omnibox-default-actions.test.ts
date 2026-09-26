import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildOmnibarDefaultActions, omnibarDefaultActionContext, performOmnibarDefaultAction,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-default-actions'
import { NEWTAB_URL, parseTerminalPopoutPageUrl } from '../../src/shared/internal-pages/urls'

function fixture() {
  const calls: Array<{ kind: string; url?: string; group?: string; anchor?: number | null }> = []
  const tabs = {
    tabs: [{ tabId: 7 }, { tabId: 8 }],
    tabGroups: [{ id: 'group', tabIds: [7] }],
    addTab: async (url?: string) => { calls.push({ kind: 'tab', url }); return 9 },
    addTabToGroupRight: async (group: string) => { calls.push({ kind: 'group', group }); return 9 },
    splitTabWithUrl: async (url: string, direction?: string, options?: { anchorTabId?: number | null }) => {
      assert.equal(direction, 'right')
      calls.push({ kind: 'split', url, anchor: options?.anchorTabId })
      return 9
    },
  } as unknown as Parameters<typeof performOmnibarDefaultAction>[3]
  return { tabs, calls }
}

test('default actions are ordered and the group action only appears on a group member', () => {
  const { tabs } = fixture()
  for (const tabId of [null, 8, 99]) {
    const context = omnibarDefaultActionContext(tabs, tabId)
    assert.deepEqual(buildOmnibarDefaultActions('p', context).map(row => row.title), ['New Terminal', 'New Chat'])
  }
  const rows = buildOmnibarDefaultActions('p', omnibarDefaultActionContext(tabs, 7))
  assert.deepEqual(rows.map(row => row.title), ['New Tab in Group', 'New Terminal', 'New Chat'])
  assert.equal(rows.every(row => row.url === '' && !row.requestId), true)
  assert.equal(rows[1].affordance, 'Hold ⌘ to split')
})

test('group action preserves the captured group and never silently retargets', async () => {
  const { tabs, calls } = fixture()
  const context = omnibarDefaultActionContext(tabs, 7)
  await performOmnibarDefaultAction('new-tab-in-group', context, true, tabs)
  assert.deepEqual(calls, [{ kind: 'group', group: 'group' }])
  const changed = { ...tabs, tabGroups: [] }
  await assert.rejects(performOmnibarDefaultAction('new-tab-in-group', context, false, changed), /original tab group/)
  assert.equal(calls.length, 1)
})

test('new chat uses a real new chat URL and Command splits against the opening tab', async () => {
  const { tabs, calls } = fixture()
  const context = omnibarDefaultActionContext(tabs, 7)
  await performOmnibarDefaultAction('new-chat', context, false, tabs)
  await performOmnibarDefaultAction('new-chat', context, true, tabs)
  assert.deepEqual(calls, [{ kind: 'tab', url: NEWTAB_URL }, { kind: 'split', url: NEWTAB_URL, anchor: 7 }])
})

test('each terminal gets an independent valid terminal session in normal and split variants', async () => {
  const { tabs, calls } = fixture()
  const context = omnibarDefaultActionContext(tabs, 7)
  let sequence = 0
  for (const command of [false, true]) {
    await performOmnibarDefaultAction('new-terminal', context, command, tabs, () => `terminal-${++sequence}`)
  }
  assert.deepEqual(calls.map(c => c.kind), ['tab', 'split'])
  const payloads = calls.map(c => parseTerminalPopoutPageUrl(c.url!))
  assert.equal(payloads.every(p => p?.allowHomeDirectory), true)
  assert.notEqual(payloads[0]?.scopeId, payloads[1]?.scopeId)
  assert.notEqual(payloads[0]?.terminalInstanceId, payloads[1]?.terminalInstanceId)
  assert.equal(calls[1].anchor, 7)
})

test('empty window creates normally even with Command and missing anchor never retargets', async () => {
  const { tabs, calls } = fixture()
  await performOmnibarDefaultAction('new-chat', { anchorTabId: null, groupId: null }, true, tabs)
  assert.equal(calls[0].kind, 'tab')
  await assert.rejects(performOmnibarDefaultAction('new-chat',
    { anchorTabId: 99, groupId: null }, true, tabs), /no longer available/)
  assert.equal(calls.length, 1)
})

test('blank split picker fills the captured pane for terminal/chat, regardless of Command', async () => {
  for (const action of ['new-terminal', 'new-chat'] as const) {
    for (const commandHeld of [false, true]) {
      const { tabs, calls } = fixture()
      tabs.tabs = [{ tabId: 7, url: 'about:blank' }] as typeof tabs.tabs
      const context = { anchorTabId: 7, groupId: 'group', replaceBlankTab: true }
      const navigations: Array<{ tabId: number; url: string }> = []
      assert.deepEqual(buildOmnibarDefaultActions('p', context).map(row => [row.title, row.affordance]),
        [['New Terminal', undefined], ['New Chat', undefined]])
      const result = await performOmnibarDefaultAction(action, context, commandHeld, tabs, () => 'terminal',
        (tabId, url) => { navigations.push({ tabId, url }) })
      assert.equal(result, 7)
      assert.deepEqual(calls, [], 'must not create a standalone tab or a third split leaf')
      assert.equal(navigations.length, 1)
      assert.equal(navigations[0].tabId, 7)
      if (action === 'new-terminal') {
        assert.equal(parseTerminalPopoutPageUrl(navigations[0].url)?.ownerBrowserTabId, 7)
      } else assert.equal(navigations[0].url, NEWTAB_URL)
    }
  }
})

test('a stale blank-pane action cannot overwrite a navigated or closed page', async () => {
  for (const currentTabs of [[], [{ tabId: 7, url: 'https://example.test' }]]) {
    const { tabs, calls } = fixture()
    tabs.tabs = currentTabs as typeof tabs.tabs
    await assert.rejects(performOmnibarDefaultAction('new-chat',
      { anchorTabId: 7, groupId: null, replaceBlankTab: true }, false, tabs, undefined,
      () => { assert.fail('must not navigate') }), /no longer available/)
    assert.deepEqual(calls, [])
  }
})
