import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChatPageSnapshot } from '../../src/shared/internal-pages/contracts/chat.ts'
import { computeChatSnapshotSignature } from '../../src/shared/internal-pages/chat-snapshot-signature.ts'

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
      agentRuns: [{ id: 'r0', items: [{ text: 'thinking...' }] }],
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

test('git status / branch changes change the signature', () => {
  const dirty = base()
  ;(dirty.surface as any).git.status = 'dirty'
  assert.notEqual(sig(base()), sig(dirty))

  const branch = base()
  ;(branch.surface as any).git.currentBranch = 'feature'
  assert.notEqual(sig(base()), sig(branch))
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
