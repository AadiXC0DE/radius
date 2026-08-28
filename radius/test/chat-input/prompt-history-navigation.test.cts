const assert: typeof import('node:assert/strict') = require('node:assert/strict')
const { readFileSync } = require('node:fs') as typeof import('node:fs')
const { join } = require('node:path') as typeof import('node:path')
const test = require('node:test') as typeof import('node:test')

const {
  resolvePromptHistoryNavigation,
} = require('../../../packages/chat-ui/src/composer/promptHistoryNavigation.ts') as typeof import('../../../packages/chat-ui/src/composer/promptHistoryNavigation')

const repoRoot = join(__dirname, '../../..')

test('prompt history walks newest to oldest and then back to the scratch draft', () => {
  const newest = resolvePromptHistoryNavigation('ArrowUp', 3, null)
  assert.deepEqual(newest, { kind: 'entry', cursor: 2 })

  const older = resolvePromptHistoryNavigation('ArrowUp', 3, newest.cursor)
  assert.deepEqual(older, { kind: 'entry', cursor: 1 })

  const newer = resolvePromptHistoryNavigation('ArrowDown', 3, older.cursor)
  assert.deepEqual(newer, { kind: 'entry', cursor: 2 })

  assert.deepEqual(
    resolvePromptHistoryNavigation('ArrowDown', 3, newer.cursor),
    { kind: 'scratch', cursor: null },
  )
})

test('prompt history clamps at the oldest entry and ignores ArrowDown before navigation starts', () => {
  assert.deepEqual(
    resolvePromptHistoryNavigation('ArrowUp', 2, 0),
    { kind: 'entry', cursor: 0 },
  )
  assert.deepEqual(
    resolvePromptHistoryNavigation('ArrowDown', 2, null),
    { kind: 'none', cursor: null },
  )
  assert.deepEqual(
    resolvePromptHistoryNavigation('ArrowUp', 0, null),
    { kind: 'none', cursor: null },
  )
})

test('the shared composer prioritizes queued edits and both surfaces provide scoped history', () => {
  const inputSource = readFileSync(
    join(repoRoot, 'packages/chat-ui/src/composer/ChatInput.tsx'),
    'utf8',
  )
  const hostSurfaceSource = readFileSync(
    join(repoRoot, 'radius/src/renderer/features/chat/components/chat-surface.tsx'),
    'utf8',
  )
  const pageSurfaceSource = readFileSync(
    join(repoRoot, 'radius/src/renderer/internal-pages/chat/main.tsx'),
    'utf8',
  )

  const queuedEditIndex = inputSource.indexOf('const lastQueuedMessage =')
  const historyNavigationIndex = inputSource.indexOf('const navigation = resolvePromptHistoryNavigation(')
  assert.ok(queuedEditIndex > 0)
  assert.ok(historyNavigationIndex > queuedEditIndex)
  assert.match(inputSource, /const queuedMessageEditActiveRef = React\.useRef\(false\)/)
  assert.match(inputSource, /editor\.view\.endOfTextblock\(key === 'ArrowUp' \? 'up' : 'down'\)/)
  assert.match(inputSource, /if \(!isPromptHistoryCaretBoundary\(editorRef\.current, event\.key\)\) return false/)
  assert.match(inputSource, /if \(queuedMessageEditActiveRef\.current\) \{[\s\S]*return true/)
  assert.match(inputSource, /if \(!event\.repeat\) beginQueuedMessageEdit\(lastQueuedMessage\.id\)/)

  assert.match(hostSurfaceSource, /promptHistoryEntries=\{promptHistoryEntries\}/)
  assert.match(hostSurfaceSource, /scopeKey: `\$\{surfaceId\}:\$\{activeConversation\.scopeId\}:\$\{activeConversation\.conversation\.id\}`/)
  assert.match(hostSurfaceSource, /const queuedMessage = queuedMessages\[queuedMessages\.length - 1\]/)
  assert.match(hostSurfaceSource, /if \(!queuedMessage \|\| queuedMessage\.id !== id\) return/)
  assert.match(pageSurfaceSource, /scopeKey: `chat-page:\$\{resolvedChatId \?\? 'new-chat'\}`/)
  assert.match(pageSurfaceSource, /const queued = hostQueuedMessages\?\.\[hostQueuedMessages\.length - 1\]/)
  assert.match(pageSurfaceSource, /const queued = queuedMessages\[queuedMessages\.length - 1\]/)
  assert.match(pageSurfaceSource, /const nextDraft = \[queued\.inputText, draft\]/)
  assert.match(pageSurfaceSource, /editor\?\.commands\?\.focus\?\.\('end'\)/)
})
