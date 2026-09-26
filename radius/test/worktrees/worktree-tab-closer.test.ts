import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import type { WorktreeCloseTabsRequest, WorktreeTabScope } from '../../src/shared/worktrees/contracts.ts'
import {
  WorktreeTabCloser,
  type WorktreeNativeTab,
  type WorktreeTabWindow,
} from '../../src/main/features/worktrees/worktree-tab-closer.ts'
import {
  worktreeOwnsGroupMetadata,
  worktreeOwnsTabMetadata,
  worktreeScopeFromGroupMetadata,
} from '../../src/shared/worktrees/tab-ownership.ts'

const scope = { workspaceId: 'workspace-1', rootPath: '/tmp/worktree' }
const metadata = { radius: { tabExtras: { workspaceId: scope.workspaceId, projectPath: scope.rootPath } } }
const groupMetadata = { radius: { group: { projectId: 'project:%2Ftmp%2Fworktree', workspaceKind: 'worktree' } } }

class Contents extends EventEmitter {
  destroyed = false
  closeRequested = false
  autoDestroy = true

  constructor(readonly id: number) { super() }

  isDestroyed(): boolean { return this.destroyed }

  close(): void {
    this.closeRequested = true
    if (this.autoDestroy) this.destroy()
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroyed')
  }
}

function nativeTab(id: number, options: { metadata?: unknown; groupId?: number; contents?: Contents | null } = {}) {
  const contents = options.contents === undefined ? new Contents(id + 100) : options.contents
  return {
    id,
    groupId: options.groupId ?? -1,
    metadata: options.metadata,
    contents: () => contents,
  }
}

class Window implements WorktreeTabWindow {
  current: WorktreeNativeTab[] = []
  nativeGroups: { id: number; metadata?: unknown }[] = []
  requests: WorktreeCloseTabsRequest[] = []
  forced: number[] = []
  beforeClose?: (request: WorktreeCloseTabsRequest) => Promise<void>

  constructor(readonly id: number) {}

  tabs() { return this.current }
  groups() { return this.nativeGroups }

  async closeTabs(request: WorktreeCloseTabsRequest) {
    this.requests.push(request)
    if (this.beforeClose) return this.beforeClose(request)
    const closing = new Set(request.tabIds)
    this.current = this.current.filter((tab) => !closing.has(tab.id))
  }

  forceClose(tab: WorktreeNativeTab) {
    this.forced.push(tab.id)
    this.current = this.current.filter((candidate) => candidate.id !== tab.id)
  }

  deleteGroup(groupId: number) {
    this.nativeGroups = this.nativeGroups.filter((group) => group.id !== groupId)
  }

  closeEmptyWindow() {
    assert.equal(this.current.length, 0)
    this.nativeGroups = []
  }
}

test('ownership matches ungrouped workspace tabs and native project groups, not the source repository', () => {
  assert.equal(worktreeOwnsTabMetadata(scope, metadata), true)
  assert.equal(worktreeOwnsTabMetadata(scope, { radius: { tabExtras: { sourceProjectPath: scope.rootPath } } }), false)
  assert.equal(worktreeOwnsTabMetadata(scope, { radius: { tabExtras: { projectPath: `${scope.rootPath}-other` } } }), false)
  assert.equal(worktreeOwnsTabMetadata(scope, { radius: { tabExtras: { projectPath: `${scope.rootPath}/` } } }), true)
  assert.equal(worktreeOwnsGroupMetadata(scope, groupMetadata), true)
  assert.deepEqual(worktreeScopeFromGroupMetadata(groupMetadata), { rootPath: scope.rootPath, workspaceId: '' })
})

test('one native batch per window covers grouped, ungrouped, and lazy tabs without touching neighbors', async () => {
  const first = new Window(1)
  const second = new Window(2)
  first.nativeGroups = [{ id: 4, metadata: groupMetadata }]
  first.current = [nativeTab(1, { metadata }), nativeTab(2, { groupId: 4 }), nativeTab(3)]
  second.current = [nativeTab(4, { metadata, contents: null }), nativeTab(5)]
  const closer = new WorktreeTabCloser(() => [first, second])
  await closer.stop(scope)
  assert.deepEqual(first.requests.filter((request) => request.tabIds.length > 0).map((request) => request.tabIds), [[1, 2]])
  assert.deepEqual(second.requests.map((request) => request.tabIds), [[4]])
  assert.deepEqual(first.current.map((tab) => tab.id), [3])
  assert.deepEqual(second.current.map((tab) => tab.id), [5])
  assert.deepEqual(first.nativeGroups, [])
  assert.equal(closer.hasActive(scope), false)
})

test('logical tab removal does not complete until the real contents are destroyed', async () => {
  const window = new Window(1)
  const contents = new Contents(101)
  contents.autoDestroy = false
  window.current = [nativeTab(1, { metadata, contents })]
  const closer = new WorktreeTabCloser(() => [window])
  let completed = false
  const stopping = closer.stop(scope).then(() => { completed = true })
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(window.current.length, 0)
  assert.equal(completed, false)
  assert.equal(closer.hasActive(scope), true)
  assert.equal(contents.closeRequested, true)
  contents.destroy()
  await stopping
  assert.equal(completed, true)
  assert.equal(contents.listenerCount('destroyed'), 0)
  assert.equal(closer.hasActive(scope), false)
})

test('partial fast close forces every remaining target and reconciles the final layout', async () => {
  const window = new Window(1)
  window.current = [nativeTab(1, { metadata }), nativeTab(2, { metadata }), nativeTab(3)]
  window.beforeClose = async (request) => {
    if (request.tabIds.length > 0) {
      window.current = window.current.filter((tab) => tab.id !== 1)
      throw new Error('beforeunload')
    }
  }
  const closer = new WorktreeTabCloser(() => [window])
  await closer.stop(scope)
  assert.deepEqual(window.forced, [2])
  assert.deepEqual(window.requests.map((request) => request.tabIds), [[1, 2], []])
  assert.notEqual(window.requests[0].operationId, window.requests[1].operationId)
  assert.deepEqual(window.current.map((tab) => tab.id), [3])
  assert.equal(closer.hasActive(scope), false)
})

test('native verification recovers a lying acknowledgment and a crashed renderer', async () => {
  for (const crash of [false, true]) {
    const window = new Window(1)
    window.current = [nativeTab(1, { metadata })]
    window.beforeClose = async () => { if (crash) throw new Error('renderer gone') }
    const closer = new WorktreeTabCloser(() => [window])
    await closer.stop(scope)
    assert.deepEqual(window.forced, [1])
    assert.equal(closer.hasActive(scope), false)
  }
})

test('a target moved to another window during close is still retired', async () => {
  const first = new Window(1)
  const second = new Window(2)
  const target = nativeTab(1, { metadata })
  first.current = [target]
  second.current = [nativeTab(2)]
  first.beforeClose = async (request) => {
    if (!request.tabIds.includes(target.id)) return
    first.current = []
    second.current.push({ ...target, metadata: undefined })
  }
  const closer = new WorktreeTabCloser(() => [first, second])
  await closer.stop(scope)
  assert.deepEqual(second.forced, [1])
  assert.equal(target.contents()?.isDestroyed(), true)
  assert.deepEqual(second.current.map((tab) => tab.id), [2])
})

test('late workspace tabs are swept while unrelated tabs survive', async () => {
  const window = new Window(1)
  window.current = [nativeTab(1, { metadata })]
  window.beforeClose = async (request) => {
    if (request.tabIds.length > 0) window.current = [nativeTab(2, { metadata }), nativeTab(3)]
  }
  const closer = new WorktreeTabCloser(() => [window])
  await closer.stop(scope)
  assert.deepEqual(window.forced, [2])
  assert.deepEqual(window.current.map((tab) => tab.id), [3])
  assert.equal(closer.hasActive(scope), false)
})

test('unrelated windows do not delay deletion or receive close requests', async () => {
  const affected = new Window(1)
  const unrelated = new Window(2)
  affected.current = [nativeTab(1, { metadata })]
  unrelated.current = [nativeTab(2)]
  unrelated.beforeClose = () => { throw new Error('Unrelated renderer must not be contacted') }
  await new WorktreeTabCloser(() => [affected, unrelated]).stop(scope)
  assert.deepEqual(unrelated.requests, [])
  assert.deepEqual(unrelated.forced, [])
})

test('late closure removes only empty worktree group sidecars', () => {
  const window = new Window(1)
  window.current = [nativeTab(1)]
  window.nativeGroups = [{ id: 4, metadata: groupMetadata }, { id: 5 }]
  const closer = new WorktreeTabCloser(() => [window])
  assert.equal(closer.cleanupWindow(scope, window), true)
  assert.deepEqual(window.nativeGroups, [{ id: 5 }])
  assert.equal(closer.cleanupWindow(scope, window), false)
})

test('timed-out destruction stays tracked and retry joins the orphaned contents', async () => {
  const window = new Window(1)
  const contents = new Contents(101)
  contents.autoDestroy = false
  window.current = [nativeTab(1, { metadata, contents })]
  const closer = new WorktreeTabCloser(() => [window], 10)
  await assert.rejects(closer.stop(scope), /did not finish closing/)
  assert.equal(closer.hasActive(scope), true)
  assert.equal(closer.isClosing(1), false)
  assert.equal(contents.listenerCount('destroyed'), 1)
  contents.autoDestroy = true
  await closer.stop(scope)
  assert.equal(closer.hasActive(scope), false)
  assert.equal(contents.listenerCount('destroyed'), 0)
})

test('repeated deletion cycles leave no workspace resources or listeners', async () => {
  const window = new Window(1)
  const closer = new WorktreeTabCloser(() => [window])
  for (let iteration = 0; iteration < 50; iteration += 1) {
    const currentScope: WorktreeTabScope = { ...scope, workspaceId: `workspace-${iteration}` }
    const contents = new Contents(iteration + 100)
    window.current = [nativeTab(iteration + 1, { metadata, contents })]
    await closer.stop(currentScope)
    assert.equal(closer.hasActive(currentScope), false)
    assert.equal(contents.listenerCount('destroyed'), 0)
    assert.equal(window.current.length, 0)
  }
})
