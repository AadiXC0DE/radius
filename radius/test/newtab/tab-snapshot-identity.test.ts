import assert from 'node:assert/strict'
import test from 'node:test'

import { applyBoundNewtabTabSnapshot } from '../../src/renderer/internal-pages/newtab/newtab-tab-snapshot.ts'
import { initialProjectAttachmentSource, parseProjectAttachmentFromQuery } from '../../src/renderer/internal-pages/newtab/use-newtab-snapshot.ts'

test('project label is available before the page-info bridge answers', () => {
  const search = '?projectAttached=1&projectLabel=Instant&worktreeStatus=creating'
  const initial = parseProjectAttachmentFromQuery(initialProjectAttachmentSource(null, search))
  assert.equal(initial.projectLabel, 'Instant')
  assert.equal(initial.worktreeStatus, 'creating')
  const authoritative = parseProjectAttachmentFromQuery(initialProjectAttachmentSource({ query: {} }, search))
  assert.equal(authoritative.projectLabel, null)
})

test('new worktree URLs seed the preparing state before the host snapshot arrives', () => {
  assert.deepEqual(parseProjectAttachmentFromQuery({
    query: {
      projectAttached: '1',
      projectLabel: 'Fast Worktree',
      worktreeStatus: 'creating',
    },
  }), {
    projectPath: '__attached__',
    projectLabel: 'Fast Worktree',
    workspaceKind: 'worktree',
    worktreeStatus: 'creating',
  })
})

test('newtab project snapshots bind permanently to one browser tab id', () => {
  const initial = {
    browserTabId: null,
    automationGroupId: null,
    projectAttachment: {
      projectPath: null,
      projectLabel: null,
    },
  }
  const bound = applyBoundNewtabTabSnapshot(initial, {
    browserTabId: 41,
    automationGroupId: 'group_codex',
    projectAttachment: {
      projectPath: '/work/codex',
      projectLabel: 'Codex',
    },
  })

  assert.equal(bound.browserTabId, 41)
  assert.equal(bound.automationGroupId, 'group_codex')
  assert.equal(bound.projectAttachment.projectLabel, 'Codex')

  const rejected = applyBoundNewtabTabSnapshot(bound, {
    browserTabId: 42,
    automationGroupId: 'group_radius',
    projectAttachment: {
      projectPath: '/work/radius',
      projectLabel: 'Radius',
    },
  })

  assert.equal(rejected, bound)
  assert.equal(rejected.projectAttachment.projectLabel, 'Codex')
})

test('newtab project snapshots continue updating for the bound browser tab', () => {
  const current = {
    browserTabId: 41,
    automationGroupId: 'group_codex',
    projectAttachment: {
      projectPath: '/work/codex',
      projectLabel: 'Codex',
    },
  }
  const updated = applyBoundNewtabTabSnapshot(current, {
    browserTabId: 41,
    automationGroupId: 'group_research',
    projectAttachment: {
      projectPath: null,
      projectLabel: null,
    },
  })

  assert.notEqual(updated, current)
  assert.equal(updated.browserTabId, 41)
  assert.equal(updated.automationGroupId, 'group_research')
  assert.equal(updated.projectAttachment.projectLabel, null)
})
