import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getProjectGitCreateBranchError,
  sanitizeProjectGitBranchInput,
} from '../../src/renderer/features/project-git/lib/branch-validation.ts'

test('sanitizeProjectGitBranchInput replaces spaces and removes characters git never accepts in branch names', () => {
  assert.equal(sanitizeProjectGitBranchInput('radius /bad~branch:name'), 'radius-/badbranchname')
})

test('getProjectGitCreateBranchError catches common invalid ref names', () => {
  assert.equal(getProjectGitCreateBranchError('main', ['main']), 'Branch already exists.')
  assert.equal(getProjectGitCreateBranchError('/topic', []), 'Branch name cannot start with "/".')
  assert.equal(getProjectGitCreateBranchError('topic/', []), 'Branch name cannot end with "/".')
  assert.equal(getProjectGitCreateBranchError('topic..name', []), 'Branch name cannot contain "..".')
  assert.equal(getProjectGitCreateBranchError('topic@{name', []), 'Branch name cannot contain "@{".')
  assert.equal(getProjectGitCreateBranchError('topic/.hidden', []), 'Branch path parts cannot start with ".".')
  assert.equal(getProjectGitCreateBranchError('topic/name.lock', []), 'Branch path parts cannot end with ".lock".')
})
