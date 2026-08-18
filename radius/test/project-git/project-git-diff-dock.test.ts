import assert from 'node:assert/strict'
import test from 'node:test'

import {
  reconcileProjectGitDiffDockStateForProject,
  shouldAcceptProjectGitDiffToggle,
  type ProjectGitDiffDockState,
} from '../../src/renderer/features/project-git/diff/lib/project-git-diff-dock-state.ts'

test('project diff dock guard accepts matching tab and project', () => {
  assert.equal(
    shouldAcceptProjectGitDiffToggle(
      { browserTabId: 7, projectPath: '/tmp/work', action: 'open' },
      { browserTabId: 7, projectPath: '/tmp/work' },
    ),
    true,
  )
})

test('project diff dock guard rejects a different tab', () => {
  assert.equal(
    shouldAcceptProjectGitDiffToggle(
      { browserTabId: 8, projectPath: '/tmp/work' },
      { browserTabId: 7, projectPath: '/tmp/work' },
    ),
    false,
  )
})

test('project diff dock guard rejects a different project', () => {
  assert.equal(
    shouldAcceptProjectGitDiffToggle(
      { browserTabId: 7, projectPath: '/tmp/other' },
      { browserTabId: 7, projectPath: '/tmp/work' },
    ),
    false,
  )
})

test('project diff dock state closes when project is cleared or changed', () => {
  const openState: ProjectGitDiffDockState = {
    open: true,
    initialFilePath: 'src/index.ts',
    projectPath: '/tmp/work',
    projectLabel: 'Work',
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    turnFiles: [{ path: 'src/index.ts', additions: 1, deletions: 0, diffContent: '+new' }],
  }

  assert.equal(
    reconcileProjectGitDiffDockStateForProject(openState, '/tmp/work'),
    openState,
  )
  assert.deepEqual(
    reconcileProjectGitDiffDockStateForProject(openState, null),
    { open: false, initialFilePath: null, projectPath: null, projectLabel: null, conversationId: null, turnId: null, turnFiles: [] },
  )
  assert.deepEqual(
    reconcileProjectGitDiffDockStateForProject(openState, '/tmp/other'),
    { open: false, initialFilePath: null, projectPath: null, projectLabel: null, conversationId: null, turnId: null, turnFiles: [] },
  )
})
