import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { resolveChatReviewDiffTarget } from '../../src/shared/chat/review-diff-target.ts'

const CHAT_SURFACE_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/features/chat/components/chat-surface.tsx'),
  'utf8',
)

test('chat file review opens the last-turn diff in a split tab', () => {
  assert.match(CHAT_SURFACE_SOURCE, /buildSolCoreProjectGitDiffPageUrl/)
  assert.match(CHAT_SURFACE_SOURCE, /const \{ addTab, splitTabWithUrl \} = useTabs\(\)/)
  assert.match(CHAT_SURFACE_SOURCE, /const turnId = context\.turnId \?\? context\.run\.turnId \?\? null/)
  assert.match(
    CHAT_SURFACE_SOURCE,
    /const diffUrl = buildSolCoreProjectGitDiffPageUrl\(\{[\s\S]*?projectPath: reviewDiffTarget\.projectPath,[\s\S]*?initialFilePath: context\.selectedFilePath,[\s\S]*?turnId,[\s\S]*?\}\)/,
  )
  assert.match(CHAT_SURFACE_SOURCE, /splitTabWithUrl\(diffUrl, 'right'\)/)
  assert.match(
    CHAT_SURFACE_SOURCE,
    /onReviewFileChanges=\{canOpenReviewDiff \? handleReviewFileChanges : undefined\}/,
  )
  assert.doesNotMatch(CHAT_SURFACE_SOURCE, /canOpenReviewDiffDrawer/)
  assert.doesNotMatch(CHAT_SURFACE_SOURCE, /useOptionalProjectGitDiffDock/)
})

test('chat file review emits debug logs around target resolution and split open', () => {
  assert.match(CHAT_SURFACE_SOURCE, /debugChatReviewDiff\('review:target-resolved'/)
  assert.match(CHAT_SURFACE_SOURCE, /debugChatReviewDiff\('review:click'/)
  assert.match(CHAT_SURFACE_SOURCE, /debugChatReviewDiff\('review:open-split'/)
  assert.match(CHAT_SURFACE_SOURCE, /debugChatReviewDiff\('review:open-split-result'/)
  assert.match(CHAT_SURFACE_SOURCE, /warnChatReviewDiff\('review:missing-target'/)
  assert.match(CHAT_SURFACE_SOURCE, /warnChatReviewDiff\('review:missing-turn-id'/)
})

test('review diff target falls back to an attached diffs tab URL', () => {
  assert.deepEqual(
    resolveChatReviewDiffTarget({
      identity: {
        projectPath: null,
        projectLabel: null,
        cwdPath: null,
      },
      currentBrowserTabUrl: 'sol://diffs/?projectPath=%2FUsers%2Fexample%2Fdemo&projectLabel=Demo',
    }),
    {
      projectPath: '/Users/example/demo',
      projectLabel: 'Demo',
      source: 'diff-url',
    },
  )
})

test('review diff target prefers explicit project identity and can fall back to workspace paths', () => {
  assert.deepEqual(
    resolveChatReviewDiffTarget({
      identity: {
        projectPath: '/Users/example/project',
        projectLabel: 'Project',
        cwdPath: '/Users/example/cwd',
        persistenceRootPath: 'browser-shell:scratch:profile:tab-1:conversation',
      },
      currentBrowserTabUrl: 'sol://diffs/?projectPath=%2FUsers%2Fexample%2Fdiff',
    }),
    {
      projectPath: '/Users/example/project',
      projectLabel: 'Project',
      source: 'projectPath',
    },
  )

  assert.deepEqual(
    resolveChatReviewDiffTarget({
      identity: {
        projectPath: null,
        projectLabel: 'Workspace',
        cwdPath: '/Users/example/cwd',
        persistenceRootPath: 'browser-shell:scratch:profile:tab-1:conversation',
      },
      currentBrowserTabUrl: 'https://example.com/',
    }),
    {
      projectPath: '/Users/example/cwd',
      projectLabel: 'Workspace',
      source: 'cwdPath',
    },
  )

  assert.deepEqual(
    resolveChatReviewDiffTarget({
      identity: {
        projectPath: null,
        projectLabel: null,
        cwdPath: null,
        workspaceRootPath: null,
        sourceProjectPath: null,
        persistenceRootPath: 'browser-shell:scratch:profile:tab-1:conversation',
      },
      currentBrowserTabUrl: 'https://example.com/',
    }),
    {
      projectPath: 'browser-shell:scratch:profile:tab-1:conversation',
      projectLabel: null,
      source: 'persistenceRootPath',
    },
  )
})
