import assert from 'node:assert/strict'
import test from 'node:test'

import { applyBoundNewtabTabSnapshot } from '../../src/renderer/internal-pages/newtab/newtab-tab-snapshot.ts'

test('newtab project snapshots bind permanently to one browser tab id', () => {
  const initial = {
    browserTabId: null,
    projectAttachment: {
      projectPath: null,
      projectLabel: null,
    },
  }
  const bound = applyBoundNewtabTabSnapshot(initial, {
    browserTabId: 41,
    projectAttachment: {
      projectPath: '/work/codex',
      projectLabel: 'Codex',
    },
  })

  assert.equal(bound.browserTabId, 41)
  assert.equal(bound.projectAttachment.projectLabel, 'Codex')

  const rejected = applyBoundNewtabTabSnapshot(bound, {
    browserTabId: 42,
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
    projectAttachment: {
      projectPath: '/work/codex',
      projectLabel: 'Codex',
    },
  }
  const updated = applyBoundNewtabTabSnapshot(current, {
    browserTabId: 41,
    projectAttachment: {
      projectPath: null,
      projectLabel: null,
    },
  })

  assert.notEqual(updated, current)
  assert.equal(updated.browserTabId, 41)
  assert.equal(updated.projectAttachment.projectLabel, null)
})
