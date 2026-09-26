import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChatPageSnapshot } from '../../src/shared/internal-pages/contracts/chat.ts'
import { computeChatSnapshotSignature } from '../../src/shared/internal-pages/chat-snapshot-signature.ts'

test('restoration geometry arrival and revision invalidate the snapshot signature without text changes', () => {
  const snapshot = base()
  const before = computeChatSnapshotSignature(snapshot)
  snapshot.session!.messages[1].metadata = { restoredTurnLayout: { revision: 'turn:5:5:1' } }
  const restored = computeChatSnapshotSignature(snapshot)
  assert.notEqual(restored, before)
  snapshot.session!.messages[1].metadata = { restoredTurnLayout: { revision: 'turn:6:6:1' } }
  assert.notEqual(computeChatSnapshotSignature(snapshot), restored)
})

// A fresh, fully-populated snapshot each call (new object identity, same content).
function base(): ChatPageSnapshot {
  return {
    route: { chatId: 'chat:1', exists: true, label: 'Vex' },
    session: {
      isStreaming: false,
      faviconStatus: 'done',
      errorMessage: null,
      lastTurnEnd: null,
      messageCount: 2,
      messages: [
        { id: 'm0', role: 'user', parts: [{ type: 'text', text: 'hi' }] },
        { id: 'm1', role: 'assistant', parts: [{ type: 'text', text: 'hello there' }] },
      ],
      activeTurnId: null,
      activeTurnIndex: null,
      agentRuns: [{ runId: 'r0', key: 'k0', turnIndex: 0, items: [{ text: 'thinking...' }] }],
    },
    surface: {
      project: { projectPath: '/x' },
      git: { currentBranch: 'main', status: 'clean', branches: ['main'] },
    },
    composer: { draft: '' },
    runtime: {
      provider: 'pi',
      model: 'gpt-5.5',
      intelligenceLevel: 'high',
      speed: 'balanced',
      agentExecutionMode: 'project',
      chatMode: 'agent',
      permissionMode: 'auto-approve',
    },
    context: {
      identity: { sessionId: 'chat:1' },
      currentBrowserTab: { tabId: 't1', title: 'T', url: 'https://a' },
      openBrowserTabs: [{ tabId: 't1', title: 'T', url: 'https://a' }],
    },
    conversation: { id: 'chat:1', label: 'Vex', createdAt: 1, lastUsedAt: 2, lastMessageAt: 3 },
  } as unknown as ChatPageSnapshot
}

const sig = computeChatSnapshotSignature

test('identical content with different object identity yields the same signature', () => {
  // This is the core dedup property: the ready/hydrate cascade re-sends a fresh
  // (but content-identical) snapshot object many times; all must collapse to one.
  assert.equal(sig(base()), sig(base()))
})

test('a new message changes the signature', () => {
  const b = base()
  ;(b.session as any).messages.push({ id: 'm2', role: 'user', parts: [{ type: 'text', text: 'next' }] })
  ;(b.session as any).messageCount = 3
  assert.notEqual(sig(base()), sig(b))
})

test('streaming growth of the last message text changes the signature', () => {
  const b = base()
  ;(b.session as any).messages[1].parts[0].text = 'hello there, here is much more streamed text'
  assert.notEqual(sig(base()), sig(b))
})

test('toggling isStreaming changes the signature', () => {
  const b = base()
  ;(b.session as any).isStreaming = true
  assert.notEqual(sig(base()), sig(b))
})

test('activeTurnId / activeTurnIndex changes the signature', () => {
  const byId = base()
  ;(byId.session as any).activeTurnId = 'turn-9'
  assert.notEqual(sig(base()), sig(byId))

  const byIndex = base()
  ;(byIndex.session as any).activeTurnIndex = 3
  assert.notEqual(sig(base()), sig(byIndex))
})

test('agent run item growth changes the signature', () => {
  const b = base()
  ;(b.session as any).agentRuns[0].items.push({ text: 'tool output' })
  assert.notEqual(sig(base()), sig(b))
})

test('a same-shape run swap (only runId differs) changes the signature', () => {
  // AgentRunEntry has no `id` field — only runId/key. The fold must use those
  // for last-row identity, else a same-shape run swap (identical run count, item
  // count, and text) would leave lastId empty and dedup-skip the update.
  const b = base()
  ;(b.session as any).agentRuns[0].runId = 'r9'
  assert.notEqual(sig(base()), sig(b))
})

test('git status / branch changes change the signature', () => {
  const dirty = base()
  ;(dirty.surface as any).git.status = 'dirty'
  assert.notEqual(sig(base()), sig(dirty))

  const branch = base()
  ;(branch.surface as any).git.currentBranch = 'feature'
  assert.notEqual(sig(base()), sig(branch))
})

test('pendingSeed content (not just presence) changes the signature', () => {
  // Regression guard: a presence bit would dedup-skip a second, different seed
  // for the same conversation, so its auto-submit (main.tsx) would never fire.
  const seedA = base()
  ;(seedA.composer as any).pendingSeed = { prompt: 'do A' }
  assert.notEqual(sig(base()), sig(seedA), 'a new seed must flip the signature')

  const seedB = base()
  ;(seedB.composer as any).pendingSeed = { prompt: 'do B' }
  assert.notEqual(sig(seedA), sig(seedB), 'a different seed prompt must change the signature')

  for (const patch of [
    { prompt: 'do A', htmlContent: '<b>x</b>' },
    { prompt: 'do A', mentionContexts: [{}] },
    { prompt: 'do A', imageAttachments: [{}] },
  ]) {
    const b = base()
    ;(b.composer as any).pendingSeed = patch
    assert.notEqual(sig(seedA), sig(b), `seed field change must change the signature: ${Object.keys(patch).join(',')}`)
  }
})

test('composer draft and error changes change the signature', () => {
  const draft = base()
  ;(draft.composer as any).draft = 'typing...'
  assert.notEqual(sig(base()), sig(draft))

  const errored = base()
  ;(errored.session as any).errorMessage = 'boom'
  assert.notEqual(sig(base()), sig(errored))
})

test('label and exists changes change the signature', () => {
  const label = base()
  ;(label.route as any).label = 'Renamed'
  assert.notEqual(sig(base()), sig(label))

  const exists = base()
  ;(exists.route as any).exists = false
  assert.notEqual(sig(base()), sig(exists))
})

test('every runtime sub-field change changes the signature (plan/intelligence/speed/perm/exec)', () => {
  // Regression guard: each composer selector patches ONLY its sub-field; folding
  // runtime to provider|model alone dedup-skipped these and froze the controls.
  for (const [key, value] of [
    ['chatMode', 'plan'],
    ['intelligenceLevel', 'low'],
    ['speed', 'fast'],
    ['permissionMode', 'manual'],
    ['agentExecutionMode', 'no-project-browsing'],
    ['model', 'gpt-6'],
    ['provider', 'codex'],
  ] as const) {
    const b = base()
    ;(b.runtime as any)[key] = value
    assert.notEqual(sig(base()), sig(b), `runtime.${key} change must change the signature`)
  }
})

test('open browser tab list / current tab / tab navigation change the signature', () => {
  const added = base()
  ;(added.context as any).openBrowserTabs.push({ tabId: 't2', title: 'B', url: 'https://b' })
  assert.notEqual(sig(base()), sig(added))

  const switched = base()
  ;(switched.context as any).currentBrowserTab = { tabId: 't2', title: 'B', url: 'https://b' }
  assert.notEqual(sig(base()), sig(switched))

  const navigated = base()
  ;(navigated.context as any).openBrowserTabs[0].url = 'https://a/changed'
  assert.notEqual(sig(base()), sig(navigated))
})

test('tab title change and same-LENGTH navigation change the signature', () => {
  // Regression guard for the length-only tab fold: the @-mention list renders
  // tab.title || tab.url, so a title change (length unchanged) or a navigation
  // to a different url of identical length must NOT dedup-skip.
  const titled = base()
  ;(titled.context as any).openBrowserTabs[0].title = 'XX' // was 'T' -> 'XX' (also test plain title change)
  assert.notEqual(sig(base()), sig(titled), 'tab title change must change the signature')

  const sameLenTitle = base()
  ;(sameLenTitle.context as any).openBrowserTabs[0].title = 'X' // 'T' -> 'X', same length
  assert.notEqual(sig(base()), sig(sameLenTitle), 'same-length tab title change must change the signature')

  const sameLenUrl = base()
  ;(sameLenUrl.context as any).openBrowserTabs[0].url = 'https://b' // 'https://a' -> 'https://b', same length
  assert.notEqual(sig(base()), sig(sameLenUrl), 'same-length tab navigation must change the signature')
})

test('tab favicon-only change updates the signature', () => {
  const changed = base()
  ;(changed.context as any).openBrowserTabs[0].favicon = 'data:image/png;base64,site'
  assert.notEqual(sig(base()), sig(changed), 'favicon-only update must change the signature')
})

test('tab native identity-only change updates the signature', () => {
  const changed = base()
  ;(changed.context as any).openBrowserTabs[0].browserTabId = 'native-2'
  assert.notEqual(sig(base()), sig(changed), 'native browser identity update must change the signature')
})

test('two tabs cannot alias by shifting title/url across the join (length-prefixed)', () => {
  // ['ab'+''] vs ['a'+'b'] across two tabs must not collide.
  const a = base()
  ;(a.context as any).openBrowserTabs = [
    { tabId: 't1', title: 'ab', url: '' },
    { tabId: 't2', title: '', url: '' },
  ]
  const c = base()
  ;(c.context as any).openBrowserTabs = [
    { tabId: 't1', title: 'a', url: '' },
    { tabId: 't2', title: 'b', url: '' },
  ]
  assert.notEqual(sig(a), sig(c))
})

test('conversation label / lastUsedAt change the signature', () => {
  const relabeled = base()
  ;(relabeled.conversation as any).label = 'Renamed'
  assert.notEqual(sig(base()), sig(relabeled))

  const used = base()
  ;(used.conversation as any).lastUsedAt = 999
  assert.notEqual(sig(base()), sig(used))
})

test('signature is robust to adjacent-field aliasing (uses a separator)', () => {
  // "a" + "" vs "" + "a" must not collide.
  const a = base()
  ;(a.route as any).label = 'a'
  ;(a.session as any).faviconStatus = ''
  const c = base()
  ;(c.route as any).label = ''
  ;(c.session as any).faviconStatus = 'a'
  assert.notEqual(sig(a), sig(c))
})
