import assert from 'node:assert/strict'
import test from 'node:test'
import { createRendererAgentHarnessBridge, installRendererAgentHarnessBridge } from '../../src/renderer/features/browser-harness/renderer-agent-harness-bridge.ts'
import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import { resolveBrowserShellRuntimeSelection } from '../../src/renderer/features/chat/runtime/browser-shell-runtime-selection.ts'
import type { BrowserShellRuntimeSelection } from '../../src/shared/chat/contracts.ts'

function fixture(effectiveRuntime = { provider: 'pi', model: 'test-model' } as BrowserShellRuntimeSelection) {
  const calls: unknown[] = []
  let ready = true
  const tabs = [{ tabId: 42, url: 'https://fixture.test/', title: 'Fixture' }]
  const snapshot = {
    get ready() { return ready }, activeTabId: 42, tabs,
    splitLayout: { activeSlotId: 'slot', focusedCellId: 'page', slots: [{ id: 'slot', root: { kind: 'leaf', id: 'page', tabId: 42 } }] },
    setActiveTab: async (id: number) => { calls.push(['activate', id]) },
    separateTabFromSplit: async (id: number) => { calls.push(['separate', id]) },
  } as unknown as NativeBrowserShellTabsSourceSnapshot
  const bridge = createRendererAgentHarnessBridge({
    snapshot: () => snapshot,
    openSplit: async (target, id) => {
      calls.push(['split', target.activeTabId, id])
      tabs.push({ tabId: 43, url: `radius://chat/?id=${id}`, title: 'Chat' })
      return 43
    },
    conversations: {
      getSelectedConversationForTab: ({ browserTabId }) => ({ browserTabId, scopeId: 'scope', conversation: { id: 'eval', label: 'Eval', createdAt: 1, lastUsedAt: 1 } }),
      setPendingSeedForBrowserTab: (id, prompt) => { calls.push(['seed', id, prompt]); return true },
    },
    runtime: {
      setRuntimeSelection: (id, runtime) => { calls.push(['runtime', id, runtime]) },
      getRuntimeSelection: () => effectiveRuntime,
    },
  })
  return { bridge, calls, tabs, setReady: (value: boolean) => { ready = value } }
}

test('readiness follows the live source and tab ids remain consolidated', () => {
  const f = fixture()
  assert.deepEqual(f.bridge.getSnapshot().browserTabs[0], { tabId: 42, browserTabId: 42, url: 'https://fixture.test/', title: 'Fixture', active: true, visible: true, isChat: false, conversationId: null })
  f.setReady(false)
  assert.equal(f.bridge.getSnapshot().ready, false)
})

test('split setup binds a separate chat tab and sets runtime before the production seed', async () => {
  const f = fixture()
  const runtime = { model: 'test-model' }
  const result = await f.bridge.openChat({ conversationId: 'eval', browserTabId: 42, mode: 'split', seedPrompt: 'Inspect this page', runtime })
  assert.equal(result.surface, 'chat-split')
  assert.equal(result.sourceBrowserTabId, 42)
  assert.equal(result.browserTabId, 43)
  assert.deepEqual(f.calls, [['split', 42, 'eval'], ['runtime', 'eval', runtime], ['seed', 43, 'Inspect this page']])
  assert.equal(f.tabs[0].url, 'https://fixture.test/')
  await f.bridge.openChat({ conversationId: 'eval', mode: 'split', seedPrompt: 'Continue' })
  assert.deepEqual(f.calls.slice(3), [['activate', 43], ['seed', 43, 'Continue']])
})

test('fullscreen separates the chat tab without navigating the source', async () => {
  const f = fixture()
  assert.equal((await f.bridge.openChat({ conversationId: 'eval', mode: 'fullscreen' })).surface, 'chat-tab')
  assert.deepEqual(f.calls, [['split', 42, 'eval'], ['separate', 43]])
})

test('a closed source or unready host fails before any mutation', async () => {
  const f = fixture()
  await assert.rejects(f.bridge.openChat({ conversationId: 'eval', browserTabId: 99, mode: 'split' }), /no longer exists/)
  f.setReady(false)
  await assert.rejects(f.bridge.openChat({ conversationId: 'eval', mode: 'split' }), /not ready/)
  assert.deepEqual(f.calls, [])
})

test('model substitution fails before sending an eval prompt', async () => {
  const f = fixture()
  await assert.rejects(f.bridge.openChat({ conversationId: 'eval', mode: 'split', seedPrompt: 'Do the eval', runtime: { provider: 'pi', model: 'unsupported-model' } }), /Eval runtime selection changed/)
  assert.equal(f.calls.some(call => Array.isArray(call) && call[0] === 'seed'), false)
})

test('Codex model normalization preserves the requested model without a false substitution error', async () => {
  const f = fixture({ provider: 'codex-bridge', model: 'codex-bridge/gpt-5.6-sol' } as BrowserShellRuntimeSelection)
  const result = await f.bridge.openChat({ conversationId: 'eval', mode: 'split', seedPrompt: 'Do the eval', runtime: { provider: 'codex-bridge', model: 'gpt-5.6-sol' } })
  assert.equal(result.runtime.model, 'codex-bridge/gpt-5.6-sol')
  assert.equal(f.calls.some(call => Array.isArray(call) && call[0] === 'seed'), true)
})

test('Codex normalization still rejects an actual model substitution', async () => {
  const f = fixture({ provider: 'codex-bridge', model: 'codex-bridge/gpt-5.6-sol' } as BrowserShellRuntimeSelection)
  await assert.rejects(f.bridge.openChat({ conversationId: 'eval', mode: 'split', seedPrompt: 'Do the eval', runtime: { provider: 'codex-bridge', model: 'gpt-6-astra' } }), /Eval runtime selection changed/)
  assert.equal(f.calls.some(call => Array.isArray(call) && call[0] === 'seed'), false)
})

test('ordinary renderer windows do not expose the eval bridge', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { browserShell: { isAgentHarnessEnabled: false } } })
  try {
    installRendererAgentHarnessBridge()
    assert.equal(window.__radiusAgentHarness, undefined)
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
})

test('a pinned native Codex model survives real runtime selection before the prompt is seeded', async () => {
  let resolved = {} as BrowserShellRuntimeSelection
  const original = fixture({ provider: 'codex-bridge', model: 'codex-bridge/gpt-6-sol' } as BrowserShellRuntimeSelection)
  await original.bridge.openChat({ conversationId: 'eval', mode: 'split', seedPrompt: 'Inspect', runtime: {
    provider: 'codex-bridge', model: 'gpt-6-sol', credentialSource: 'codex-api-key',
  } })
  const call = original.calls.find(call => Array.isArray(call) && call[0] === 'runtime') as [string, string, Partial<BrowserShellRuntimeSelection>]
  resolved = resolveBrowserShellRuntimeSelection({ patch: call[2] })
  assert.equal(resolved.model, 'codex-bridge/gpt-6-sol')
  assert.equal(resolved.credentialSource, 'codex-api-key')
})

test('activateTab brings an existing tab to the front and refuses a tab that is gone', async () => {
  const f = fixture()
  await f.bridge.openChat({ conversationId: 'eval', browserTabId: 42, mode: 'fullscreen', seedPrompt: 'Inspect this page' })
  assert.deepEqual(await f.bridge.activateTab(42), { ok: true, activeTabId: 42 })
  assert.deepEqual(f.calls.at(-1), ['activate', 42])
  await assert.rejects(f.bridge.activateTab(99), /no longer exists/)
  f.setReady(false)
  await assert.rejects(f.bridge.activateTab(42), /not ready/)
})
