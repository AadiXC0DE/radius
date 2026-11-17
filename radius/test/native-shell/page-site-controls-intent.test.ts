import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents.ts'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize.ts'
import { dispatchNativeBrowserShellIntent, type DispatchNativeBrowserShellIntentInput } from '../../src/renderer/features/native-shell/native-browser-shell-intents.ts'

const fixture = JSON.parse(readFileSync(resolve(import.meta.dirname,
  '../../native/macos-native-browser-shell/src/swift/Tests/RadiusNativeTabsTests/Fixtures/native-shell-protocol-state.generated.json'), 'utf8'))
const state = sanitizeNativeBrowserShellState({ ...fixture,
  splitPaneToolbars: fixture.splitPaneToolbars.map((toolbar: object) => ({ ...toolbar, siteActionEnabled: true })),
})
const currentTab = state.tabs.find(tab => tab.tabId === state.activeTabId)!
const raw = { protocolVersion: state.protocolVersion, commandId: 'site-test', shellId: state.shellId,
  sourceRevision: state.revision, sourceNativeRevision: state.nativeRevision,
  sourceNativeLayoutRevision: state.nativeLayoutRevision, action: 'page-site-control',
  tabId: currentTab.tabId, cellId: 'cell-primary', url: currentTab.url, sessionId: 'card-1', command: 'toggle-ads' }

test('site control intent accepts only bounded, known native commands', () => {
  for (const command of ['refresh', 'toggle-ads', 'toggle-auto-pip', 'toggle-developer-mode']) {
    assert(parseNativeBrowserShellIntent(JSON.stringify({ ...raw, command })))
  }
  for (const invalid of [{ command: 'run-script' }, { sessionId: '' }, { sessionId: 'x'.repeat(129) },
    { url: 'x'.repeat(8001) }, { tabId: -1 }, { cellId: undefined }]) {
    assert.equal(parseNativeBrowserShellIntent(JSON.stringify({ ...raw, ...invalid })), null)
  }
})

test('native site commands reject a changed URL, missing pane, inactive tab and disabled capability', async () => {
  let calls = 0
  const parsed = parseNativeBrowserShellIntent(JSON.stringify(raw))!
  const input = { state, intent: parsed, actions: {}, effects: { pageSiteControl: async () => { calls++; return true } } } as unknown as DispatchNativeBrowserShellIntentInput
  assert.equal((await dispatchNativeBrowserShellIntent(input)).status, 'accepted')
  for (const extras of [{ url: 'https://elsewhere.test/' }, { cellId: 'stale-cell' }, { tabId: 999 }]) {
    const intent = { ...parsed, ...extras } as typeof parsed
    assert.equal((await dispatchNativeBrowserShellIntent({ ...input, intent })).status, 'rejected')
  }
  assert.equal((await dispatchNativeBrowserShellIntent({ ...input, state: { ...state, activeTabId: 999 } })).status, 'rejected')
  assert.equal((await dispatchNativeBrowserShellIntent({ ...input, state: { ...state,
    splitPaneToolbars: state.splitPaneToolbars.map(toolbar => ({ ...toolbar, siteActionEnabled: false })) } })).status, 'rejected')
  assert.equal(calls, 1)
})
