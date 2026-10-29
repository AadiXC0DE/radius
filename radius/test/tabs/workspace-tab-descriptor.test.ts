import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildAttachedWorkspaceNewtabUrl,
  resolveSurfaceWorktreeStatus,
  workspaceGroupLabelForStatus,
  workspaceTabDescriptorForProjectPath,
  workspaceTabExtras,
} from '../../src/renderer/features/tabs/lib/workspace-tab-descriptor.ts'

test('prepared worktree metadata includes its identity and creating status before attachment', () => {
  const extras = workspaceTabExtras({
    id: 'workspace-42',
    rootPath: '/repo/.worktrees/feature/',
    label: '  Feature branch  ',
    kind: 'worktree',
    sourceProjectPath: '/repo',
    worktree: { status: 'creating' },
  })
  assert.deepEqual(extras, {
    projectPath: '/repo/.worktrees/feature',
    projectLabel: 'Feature branch',
    persistenceRootPath: '/repo/.worktrees/feature',
    workspaceKind: 'worktree',
    workspaceId: 'workspace-42',
    sourceProjectPath: '/repo',
    worktreeStatus: 'creating',
    worktreeError: undefined,
    worktreeRetrying: undefined,
  })
})

test('workspace descriptor preserves managed worktree identity', () => {
  const descriptor = workspaceTabDescriptorForProjectPath('/repo/.worktrees/feature/', {
    worktrees: [{
      id: 'workspace-42',
      kind: 'worktree',
      rootPath: '/repo/.worktrees/feature',
      label: 'Feature branch',
      createdAt: 1,
      lastUsedAt: 2,
      updatedAt: 3,
      sourceProjectPath: '/repo',
      worktree: {
        path: '/repo/.worktrees/feature',
        gitRoot: '/repo/.git',
        managedBy: 'radius',
        createdBy: 'radius',
        status: 'ready',
      },
    }],
  })

  assert.deepEqual(descriptor, {
    id: 'workspace-42',
    rootPath: '/repo/.worktrees/feature',
    label: 'Feature branch',
    kind: 'worktree',
    workspaceId: 'workspace-42',
    sourceProjectPath: '/repo',
    worktreeStatus: 'ready',
  })
  assert.equal(new URL(buildAttachedWorkspaceNewtabUrl(descriptor)).searchParams.get('worktreeStatus'), 'ready')
})

test('worktree group labels mirror lifecycle without replacing identity', () => {
  assert.equal(workspaceGroupLabelForStatus('Fast branch', 'creating'), 'Fast branch')
  assert.equal(workspaceGroupLabelForStatus('Fast branch', 'failed'), 'Fast branch · Failed')
  assert.equal(workspaceGroupLabelForStatus('Fast branch', 'ready'), 'Fast branch')
  assert.equal(workspaceGroupLabelForStatus('Fast branch', undefined), 'Fast branch')
})

test('durable worktree state settles stale optimistic creating state', () => {
  assert.equal(resolveSurfaceWorktreeStatus('creating', 'ready'), 'ready')
  assert.equal(resolveSurfaceWorktreeStatus('creating', 'failed'), 'failed')
  assert.equal(resolveSurfaceWorktreeStatus('creating', undefined), 'creating')
  assert.equal(resolveSurfaceWorktreeStatus('ready', 'creating'), 'ready')
})

test('live retry preflight overrides the old failed record, without changing restored-tab reconciliation', () => {
  assert.equal(resolveSurfaceWorktreeStatus('creating', 'failed', true), 'creating')
  assert.equal(resolveSurfaceWorktreeStatus('creating', 'ready', true), 'creating')
  assert.equal(resolveSurfaceWorktreeStatus('failed', 'failed', false), 'failed')
  assert.equal(resolveSurfaceWorktreeStatus('creating', 'failed', false), 'failed')
  assert.equal(resolveSurfaceWorktreeStatus('ready', 'creating', false), 'ready')
  assert.equal(resolveSurfaceWorktreeStatus('ready', 'failed', true), 'ready')
})

test('workspace descriptor uses recent project metadata when available', () => {
  const descriptor = workspaceTabDescriptorForProjectPath('/repo/project', {
    recentWorkspaces: [{
      path: '/repo/project/',
      name: 'Project label',
      lastOpened: 10,
      kind: 'project',
      workspaceId: 'project-workspace',
    }],
  })

  assert.equal(descriptor.rootPath, '/repo/project')
  assert.equal(descriptor.label, 'Project label')
  assert.equal(descriptor.kind, 'project')
  assert.equal(descriptor.workspaceId, 'project-workspace')
})

test('workspace descriptor falls back to the path basename', () => {
  assert.deepEqual(workspaceTabDescriptorForProjectPath('/repo/unseen-project/'), {
    rootPath: '/repo/unseen-project',
    label: 'unseen-project',
    kind: 'project',
  })
})
