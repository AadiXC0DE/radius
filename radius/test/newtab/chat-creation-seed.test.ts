import assert from 'node:assert/strict'
import test from 'node:test'
import { chatCreationScopeKey, creationBranchLabel, readChatCreationSeed, stripChatCreationSeed, withChatCreationSeed, type ChatCreationSeed } from '../../src/shared/chat/chat-creation-seed.ts'
import { resolveNewtabLoadTarget } from '../../src/shared/internal-pages/urls.ts'
import { withChatPageContextSeed } from '../../src/shared/chat/chat-page-context.ts'

const seed: ChatCreationSeed = {
  version: 1, generation: 'test-birth',
  project: { label: 'Feature <& "branch">', scopeKey: chatCreationScopeKey('/repo/feature'), status: 'ready' },
  branch: 'feature/seed', defaultBrowserPrompt: 'visible',
}

test('birth presentation survives the bundled newtab redirect without transporting filesystem authority', () => {
  const url = withChatCreationSeed('radius://newtab/?projectAttached=1&projectLabel=Feature', seed)
  const target = resolveNewtabLoadTarget(url, 'radius://chat/')
  assert.deepEqual(readChatCreationSeed(target), seed)
  assert.equal(target.includes(encodeURIComponent('/repo/feature')), false)
  assert.equal(creationBranchLabel(readChatCreationSeed(target)), 'feature/seed')
  assert.equal(readChatCreationSeed(stripChatCreationSeed(target)), null)
})

test('same-named worktrees have separate birth identities and unknown branch remains pending', () => {
  assert.notEqual(chatCreationScopeKey('/repo/one'), chatCreationScopeKey('/repo/two'))
  assert.equal(chatCreationScopeKey('/repo/one/'), chatCreationScopeKey('/repo/one'))
  assert.equal(creationBranchLabel({ ...seed, branch: null }), 'Loading')
  assert.equal(creationBranchLabel({ ...seed, project: { ...seed.project!, status: 'failed' } }), 'Branch unavailable')
})

test('seed never crosses into external pages or accepts malformed presentation', () => {
  assert.equal(withChatCreationSeed('https://example.test', seed), 'https://example.test')
  for (const value of [null, {}, { ...seed, generation: '<script>' }, { ...seed, branch: 7 },
    { ...seed, project: { ...seed.project, scopeKey: '/private/path' } }, { ...seed, version: 2 }]) {
    assert.equal(readChatCreationSeed(`radius://chat/?radiusChatCreation=${encodeURIComponent(JSON.stringify(value))}`), null)
  }
})

test('existing conversations and subagents are not seeded as new chats', () => {
  for (const url of ['radius://chat/?id=existing', 'radius://chat/?id=existing&subagent=child']) {
    assert.equal(withChatCreationSeed(url, seed), url)
  }
  const fresh = withChatPageContextSeed('radius://chat/?id=fresh', {
    chatId: 'fresh', page: { kind: 'browser-tab', path: 'browser-tab', id: 'tab:1', tabId: 'tab:1', url: 'https://example.test', label: 'Page' },
  })
  assert.deepEqual(readChatCreationSeed(withChatCreationSeed(fresh, seed)), seed)
})


test('project and worktree glyph identities survive seed roundtrips without requiring a worktree status', () => {
  for (const workspaceKind of ['project', 'worktree'] as const) {
    const typedSeed = { ...seed, project: { label: 'Workspace', scopeKey: seed.project!.scopeKey, workspaceKind } }
    assert.deepEqual(readChatCreationSeed(withChatCreationSeed('radius://newtab/', typedSeed)), typedSeed)
  }
  const invalid = { ...seed, project: { ...seed.project, workspaceKind: 'unknown' } }
  assert.equal(readChatCreationSeed(`radius://newtab/?radiusChatCreation=${encodeURIComponent(JSON.stringify(invalid))}`), null)
})


test('a confirmed empty branch stays unselected while an unresolved branch stays pending', () => {
  const confirmed = { ...seed, branch: null, branchResolved: true }
  const roundtrip = readChatCreationSeed(withChatCreationSeed('radius://chat/', confirmed))
  assert.deepEqual(roundtrip, confirmed)
  assert.equal(creationBranchLabel(roundtrip), 'Choose a branch')
  assert.equal(creationBranchLabel({ ...confirmed, branchResolved: false }), 'Loading')
  assert.equal(creationBranchLabel({ ...confirmed, project: { ...seed.project!, status: 'creating' } }), 'Loading')
  assert.equal(creationBranchLabel({ ...confirmed, project: { ...seed.project!, status: 'failed' } }), 'Branch unavailable')
  assert.equal(readChatCreationSeed(`radius://chat/?radiusChatCreation=${encodeURIComponent(JSON.stringify({ ...confirmed, branchResolved: 'ready' }))}`), null)
})
