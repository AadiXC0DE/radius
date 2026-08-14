import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  ArchiveWorktreeConfirmationModal,
  DeleteArchivedWorktreeConfirmationModal,
} from '../../src/renderer/internal-pages/newtab/components/archive-worktree-confirmation-modal.tsx'

test('archive worktree confirmation explains the non-destructive action', () => {
  const markup = renderToStaticMarkup(
    React.createElement(ArchiveWorktreeConfirmationModal, {
      worktreeName: 'inspector-monorepo_15',
      onCancel: () => {},
      onConfirm: () => {},
    }),
  )

  assert.match(markup, /role="dialog"/)
  assert.match(markup, /aria-modal="true"/)
  assert.match(markup, /Archive worktree\?/)
  assert.match(markup, /inspector-monorepo_15/)
  assert.match(markup, /Permanent worktrees/)
  assert.match(markup, /temporary session worktrees are safely snapshotted/)
  assert.match(markup, />Cancel</)
  assert.match(markup, />Archive</)
})

test('delete archived worktree confirmation explains the destructive action', () => {
  const markup = renderToStaticMarkup(
    React.createElement(DeleteArchivedWorktreeConfirmationModal, {
      worktreeName: 'inspector-monorepo_15',
      onCancel: () => {},
      onConfirm: () => {},
    }),
  )

  assert.match(markup, /Delete archived worktree\?/)
  assert.match(markup, /Permanently delete/)
  assert.match(markup, /cannot be undone/)
  assert.match(markup, /is-destructive/)
  assert.match(markup, />Delete</)
})
