import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import { resolveChatReviewDiffTarget } from '../../src/shared/chat/review-diff-target.ts'

const CHAT_SURFACE_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/features/chat/components/chat-surface.tsx'),
  'utf8',
)
const CHAT_DIFF_REVIEW_PILL_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/features/chat/components/chat-diff-review-pill.tsx'),
  'utf8',
)
const CHAT_INTERNAL_PAGE_SOURCE = readFileSync(
  join(process.cwd(), 'src/renderer/internal-pages/chat/main.tsx'),
  'utf8',
)

test('chat file review opens the last-turn diff in a split tab', () => {
  assert.match(CHAT_SURFACE_SOURCE, /buildSolCoreProjectGitDiffPageUrl/)
  assert.match(CHAT_SURFACE_SOURCE, /const \{ splitTabWithUrl \} = useTabs\(\)/)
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

test('chat diff review pill displays compact addition and deletion counts', () => {
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /const additionsLabel = lineStatsReady \? `\+\$\{action\.additions\}` : '\+\.\.\.'/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /const deletionsLabel = lineStatsReady \? `-\$\{action\.deletions\}` : '-\.\.\.'/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /<span className="shrink-0 tabular-nums text-emerald-600 dark:text-emerald-400">\{additionsLabel\}<\/span>/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /<span className="shrink-0 tabular-nums text-red-500 dark:text-red-400">\{deletionsLabel\}<\/span>/)
  assert.doesNotMatch(CHAT_DIFF_REVIEW_PILL_SOURCE, /<span className="shrink-0">\{label\}<\/span>/)
  assert.doesNotMatch(CHAT_DIFF_REVIEW_PILL_SOURCE, /<span className="shrink-0 text-\[var\(--theme-fg-muted\)\]">\{fileLabel\}<\/span>/)
  assert.doesNotMatch(CHAT_DIFF_REVIEW_PILL_SOURCE, /`\$\{label\} \$\{fileLabel\}`/)
})

test('chat diff review pill can fall back to dirty status without displaying zero line stats', () => {
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /branchDiffEnumerate/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /ProjectGitStatusResponse/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /dirtyFileCount/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /branch-summary:status/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /branch-summary:status:fallback-selected/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /setSummary\(status\)/)
  assert.match(
    CHAT_DIFF_REVIEW_PILL_SOURCE,
    /const nextSummary = unstaged \?\? staged \?\? branch \?\? status \?\? null/,
  )
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /lineStatsReady: false/)
  assert.match(CHAT_DIFF_REVIEW_PILL_SOURCE, /lineStatsReady \? `\+\$\{action\.additions\}` : '\+\.\.\.'/)
  assert.doesNotMatch(CHAT_INTERNAL_PAGE_SOURCE, /branchStatusDiffReviewPillAction/)
  assert.doesNotMatch(CHAT_INTERNAL_PAGE_SOURCE, /statusFallbackUsed/)
  assert.doesNotMatch(
    CHAT_INTERNAL_PAGE_SOURCE,
    /fileCount: projectBranchDirtyFileCount,[\s\S]*?additions: 0,[\s\S]*?deletions: 0/,
  )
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
