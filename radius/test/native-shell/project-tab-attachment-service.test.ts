import assert from 'node:assert/strict'
import test from 'node:test'

import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import {
  RendererProjectTabAttachmentService,
  type RendererProjectAttachmentContext,
} from '../../src/renderer/features/tabs/runtime/project-tab-attachment-service.ts'
import type { ProjectTabBindingPublisher } from '../../src/renderer/features/tabs/runtime/project-tab-binding-service.ts'

function context(commit: RendererProjectAttachmentContext['commitNativeAttachment']) {
  const bindingCommits: unknown[][] = []
  const bindings: ProjectTabBindingPublisher = {
    attach: (...args) => { bindingCommits.push(args) },
    rename: () => {},
  }
  const value: RendererProjectAttachmentContext = {
    nativeRevision: 9,
    tabGroups: [],
    tabs: [{ tabId: 7, pinned: false, metadata: { existing: true } } as BrowserTab],
    commitNativeAttachment: commit,
  }
  return { bindingCommits, bindings, value }
}

test('project attachment commits native structure before shared binding state', async () => {
  const calls: string[] = []
  const result = context((input) => {
    calls.push('native')
    assert.equal(input.expectedRevision, 9)
    assert.equal(input.group.projectId, 'project:%2Frepo')
    assert.equal((input.tabMetadata as { radius?: { tabExtras?: { projectPath?: string } } })
      .radius?.tabExtras?.projectPath, '/repo')
    return {
      groupId: 'project-group',
      nativeResult: { acceptedRevision: 10, acceptedLayoutRevision: 2 },
      snapshot: {},
    } as ReturnType<RendererProjectAttachmentContext['commitNativeAttachment']>
  })
  result.bindings.attach = (...args) => {
    calls.push('binding')
    result.bindingCommits.push(args)
  }
  const service = new RendererProjectTabAttachmentService(() => result.value, result.bindings)

  assert.deepEqual(await service.attach({
    tabId: 7,
    workspace: { rootPath: '/repo/', label: 'Repo', kind: 'project' },
  }), {
    status: 'completed',
    value: {
      acceptedLayoutRevision: 2,
      acceptedRevision: 10,
      groupId: 'project-group',
      tabId: 7,
    },
  })
  assert.deepEqual(calls, ['native', 'binding'])
  assert.equal((result.bindingCommits[0]?.[1] as { rootPath?: string }).rootPath, '/repo')
})

test('project attachment does not publish binding state after native rejection', async () => {
  const result = context(() => null)
  const service = new RendererProjectTabAttachmentService(() => result.value, result.bindings)

  assert.deepEqual(await service.attach({
    tabId: 7,
    workspace: { rootPath: '/repo', label: 'Repo', kind: 'project' },
  }), {
    status: 'rejected',
    message: 'The project could not be attached to the native tab group.',
  })
  assert.deepEqual(result.bindingCommits, [])
})

test('attachment rebuilds a rejected revision from current native state before publishing', async () => {
  const revisions: number[] = []
  const result = context(input => {
    revisions.push(input.expectedRevision)
    if (revisions.length === 1) {
      result.value = { ...result.value, nativeRevision: 10 }
      throw Object.assign(new Error('revision moved'), { code: 'REVISION_CONFLICT' })
    }
    return { groupId: 'group', nativeResult: { acceptedRevision: 11, acceptedLayoutRevision: 2 },
      snapshot: {} } as ReturnType<RendererProjectAttachmentContext['commitNativeAttachment']>
  })
  const service = new RendererProjectTabAttachmentService(() => result.value, result.bindings)
  assert.equal((await service.attach({ tabId: 7, workspace: { rootPath: '/repo', label: 'Repo' } })).status, 'completed')
  assert.deepEqual(revisions, [9, 10])
  assert.equal(result.bindingCommits.length, 1)
})

test('attachment stops retrying if the tab closes after a revision conflict', async () => {
  const result = context(() => {
    result.value = { ...result.value, tabs: [] }
    throw Object.assign(new Error('revision moved'), { code: 'REVISION_CONFLICT' })
  })
  const service = new RendererProjectTabAttachmentService(() => result.value, result.bindings)
  assert.equal((await service.attach({ tabId: 7, workspace: { rootPath: '/repo', label: 'Repo' } })).status, 'rejected')
  assert.equal(result.bindingCommits.length, 0)
})
