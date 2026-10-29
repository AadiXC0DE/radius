import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveNewtabLoadTarget } from '../../src/shared/internal-pages/urls.ts'
import { buildRadiusCoreExtensionSurfaceUrl } from '../../src/shared/radius-core-surfaces/urls.ts'
import { buildAttachedWorkspaceNewtabUrl } from '../../src/renderer/features/tabs/lib/workspace-tab-descriptor.ts'
import { initialProjectAttachmentSource, parseProjectAttachmentFromQuery } from '../../src/renderer/internal-pages/newtab/project-attachment-seed.ts'

test('worktree birth metadata reaches the bundled newtab before any host snapshot', () => {
  const fallback = buildRadiusCoreExtensionSurfaceUrl('chat', { query: { presentation: 'default' } })!
  const requested = buildAttachedWorkspaceNewtabUrl({
    rootPath: '/repo/worktree', label: 'Worktree <30> & "review"', kind: 'worktree', worktreeStatus: 'creating',
  })
  const target = new URL(resolveNewtabLoadTarget(requested, fallback))
  assert.equal(target.origin, new URL(fallback).origin)
  assert.equal(target.pathname, new URL(fallback).pathname)
  assert.equal(target.searchParams.get('presentation'), 'default')
  const seed = parseProjectAttachmentFromQuery(initialProjectAttachmentSource(null, target.search))
  assert.equal(seed.projectLabel, 'Worktree <30> & "review"')
  assert.equal(seed.worktreeStatus, 'creating')
})

test('explicit Radius route parameters override default query values and retain the fragment', () => {
  const fallback = buildRadiusCoreExtensionSurfaceUrl('chat', { query: { projectLabel: 'Old' } })!
  const target = new URL(resolveNewtabLoadTarget('radius://chat/?projectAttached=1&projectLabel=New#draft', fallback))
  assert.equal(target.searchParams.get('projectLabel'), 'New')
  assert.equal(target.hash, '#draft')
})

test('third-party newtab overrides never receive Radius workspace parameters', () => {
  const fallback = 'chrome-extension://third-party/newtab.html?own=setting'
  assert.equal(resolveNewtabLoadTarget('radius://chat/?projectAttached=1&projectLabel=Private', fallback), fallback)
})

test('plain newtab routes keep the default target without inventing a project', () => {
  const fallback = buildRadiusCoreExtensionSurfaceUrl('chat')!
  assert.equal(resolveNewtabLoadTarget('radius://chat/', fallback), fallback)
  assert.equal(parseProjectAttachmentFromQuery(initialProjectAttachmentSource(null, new URL(fallback).search)).projectLabel, null)
})

test('legacy bundled newtab surfaces also retain worktree birth metadata', () => {
  const fallback = buildRadiusCoreExtensionSurfaceUrl('newtab')!
  const target = new URL(resolveNewtabLoadTarget('radius://chat/?projectAttached=1&projectLabel=Worktree', fallback))
  assert.equal(target.pathname, new URL(fallback).pathname)
  assert.equal(target.searchParams.get('projectLabel'), 'Worktree')
})
