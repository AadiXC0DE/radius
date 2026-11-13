import assert from 'node:assert/strict'
import test from 'node:test'
import { setChatDeliveryReporter } from '../../src/shared/observability/chat-delivery-diagnostics'

import type { NativeBrowserShellTabsSourceSnapshot } from '../../src/renderer/features/native-shell/native-browser-shell-tabs-source.ts'
import type { BrowserShellTabExtrasState } from '../../src/renderer/features/tabs/state/tab-extras-store.ts'
import {
  RendererTabMetadataSyncService,
} from '../../src/renderer/features/tabs/runtime/renderer-tab-metadata-sync-service.ts'

function extrasSource(initial: BrowserShellTabExtrasState) {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    replacePersistedExtras: (tabId: number, extras: BrowserShellTabExtrasState[number]) => {
      snapshot = { ...snapshot, [tabId]: extras }
      for (const listener of listeners) listener()
      return extras
    },
    publish(next: BrowserShellTabExtrasState) {
      snapshot = next
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
}

test('tab metadata sync commits extras asynchronously and resynchronizes the native value', async () => {
  const extras = extrasSource({
    1: { projectPath: '/repo/native', projectLabel: 'Native' },
  })
  let resolveCommit: ((value: boolean) => void) | null = null
  let asyncCommitCount = 0
  let syncCommitCount = 0
  const handle = {
    id: 1,
    isDestroyed: false,
    metadata: {},
    setMetadata: () => {
      syncCommitCount += 1
      return true
    },
    setMetadataAsync: (metadata: unknown) => {
      asyncCommitCount += 1
      return new Promise<boolean>((resolve) => {
        resolveCommit = (value) => {
          if (value) handle.metadata = metadata
          resolve(value)
        }
      })
    },
  }
  let sourceListener: (() => void) | null = null
  const tab = { tabId: 1, pinned: false, metadata: {} }
  const source = {
    getSnapshot: () => ({
      tabs: [tab],
      tabGroups: [],
      getWebContentsById: () => handle,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: (listener: () => void) => {
      sourceListener = listener
      return () => { sourceListener = null }
    },
  }
  let nextTimerId = 0
  const timers = new Map<number, () => void>()
  const observed: unknown[] = []
  const service = new RendererTabMetadataSyncService({
    extras,
    isClosing: () => false,
    timers: {
      clearTimeout: (timer) => { timers.delete(timer as number) },
      setTimeout: (callback) => {
        const id = ++nextTimerId
        timers.set(id, callback)
        return id
      },
    },
    warn: () => {},
  })
  const owner = {}
  service.bind(owner, source, {
    updateObservedState: (_webContents, state) => { observed.push(state.metadata) },
  })

  assert.equal(asyncCommitCount, 1)
  assert.equal(syncCommitCount, 0)
  assert.equal(observed.length, 0, 'unacknowledged desired state is not a native projection')

  sourceListener?.()
  assert.equal(asyncCommitCount, 1, 'an in-flight metadata signature must not be committed twice')

  resolveCommit?.(true)
  await Promise.resolve()
  assert.equal(timers.size, 1)
  for (const [timerId, callback] of [...timers]) {
    timers.delete(timerId)
    callback()
  }
  assert.equal(observed.length >= 2, true)
  assert.deepEqual(observed.at(-1), handle.metadata)
  assert.equal(service.release(owner), true)
  assert.equal(timers.size, 0)
  assert.equal(extras.listenerCount(), 0)
})

test('persistent Electron metadata wins initial reconciliation without a React loop', () => {
  const extras = extrasSource({
    1: { projectPath: '/repo/stale', projectLabel: 'Stale' },
  })
  const metadata = {
    electronPersistentTab: { id: 'persistent-1', kind: 'project' },
    radius: {
      tabExtras: { projectPath: '/repo/native', projectLabel: 'Native' },
    },
  }
  let metadataWrites = 0
  const handle = {
    id: 1,
    isDestroyed: false,
    metadata,
    setMetadata: () => {
      metadataWrites += 1
      return true
    },
  }
  const source = {
    getSnapshot: () => ({
      tabs: [{ tabId: 1, pinned: false, metadata }],
      tabGroups: [],
      getWebContentsById: () => handle,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: () => () => {},
  }
  const service = new RendererTabMetadataSyncService({
    extras,
    isClosing: () => false,
    warn: () => {},
  })
  const owner = {}
  service.bind(owner, source, { updateObservedState: () => {} })

  assert.equal(extras.getSnapshot()[1]?.projectPath, '/repo/native')
  assert.equal(metadataWrites, 0)
  assert.equal(service.release(owner), true)
})

test('tab metadata sync ignores an old asynchronous acknowledgement after holder replacement', async () => {
  const extras = extrasSource({ 1: { projectPath: '/repo/native' } })
  let resolveFirst: ((value: boolean) => void) | null = null
  const first = {
    id: 1,
    isDestroyed: false,
    metadata: {},
    setMetadata: () => true,
    setMetadataAsync: () => new Promise<boolean>((resolve) => { resolveFirst = resolve }),
  }
  const second = {
    id: 2,
    isDestroyed: false,
    metadata: {},
    setMetadata: () => true,
    setMetadataAsync: async (metadata: unknown) => { second.metadata = metadata; return true },
  }
  let current = first
  let sourceListener: (() => void) | null = null
  const source = {
    getSnapshot: () => ({
      tabs: [{ tabId: 1, pinned: false, metadata: {} }],
      tabGroups: [],
      getWebContentsById: () => current,
    } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: (listener: () => void) => {
      sourceListener = listener
      return () => {}
    },
  }
  const timers: Array<() => void> = []
  const observedHandleIds: number[] = []
  const service = new RendererTabMetadataSyncService({
    extras,
    isClosing: () => false,
    timers: {
      clearTimeout: () => {},
      setTimeout: (callback) => {
        timers.push(callback)
        return callback
      },
    },
    warn: () => {},
  })
  const owner = {}
  service.bind(owner, source, {
    updateObservedState: (handle) => { observedHandleIds.push(handle.id) },
  })
  current = second
  sourceListener?.()
  resolveFirst?.(true)
  await Promise.resolve()
  for (const callback of timers) callback()

  assert.equal(observedHandleIds.filter((id) => id === 1).length, 0)
  assert.equal(observedHandleIds.some((id) => id === 2), true)
  assert.equal(service.release(owner), true)
})

test('metadata sync serializes writes, coalesces edits, and does not import its stale echo', async () => {
  const extras = extrasSource({ 1: { projectPath: '/worktree', worktreeStatus: 'creating' } })
  const writes: Array<{ metadata: unknown; resolve: (value: boolean) => void }> = []
  let notify = () => {}
  const handle = {
    id: 1, isDestroyed: false, metadata: {} as unknown,
    setMetadata: () => { assert.fail('must use the non-blocking native mutation') },
    setMetadataAsync: (metadata: unknown) => new Promise<boolean>(resolve => writes.push({ metadata, resolve })),
  }
  const tab = { tabId: 1, pinned: false, metadata: {} as unknown }
  const source = {
    getSnapshot: () => ({ tabs: [tab], tabGroups: [], getWebContentsById: () => handle } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: (listener: () => void) => { notify = listener; return () => { notify = () => {} } },
  }
  const service = new RendererTabMetadataSyncService({ extras, warn: () => {} })
  const owner = {}
  service.bind(owner, source, { updateObservedState: (_handle, state) => { tab.metadata = state.metadata } })
  assert.equal(writes.length, 1)
  extras.publish({ 1: { projectPath: '/worktree', worktreeStatus: 'ready' } })
  extras.publish({ 1: { projectPath: '/worktree', worktreeStatus: 'ready', projectLabel: 'Finished' } })
  assert.equal(writes.length, 1, 'edits coalesce while the first native write is pending')

  handle.metadata = writes[0].metadata
  notify()
  assert.equal(extras.getSnapshot()[1].worktreeStatus, 'ready', 'an old creating echo cannot undo the local completion')
  // A lifecycle transaction can publish ready before the older metadata
  // write's delayed acknowledgement replays creating. Its notification may
  // be coalesced, so completion must also recognize that second old echo.
  handle.metadata = { radius: { tabExtras: { projectPath: '/worktree', worktreeStatus: 'ready', projectLabel: 'Finished' } } }
  notify()
  handle.metadata = writes[0].metadata
  writes[0].resolve(true)
  await Promise.resolve()
  assert.equal(extras.getSnapshot()[1].worktreeStatus, 'ready', 'a delayed acknowledgement is still part of the same write')
  assert.equal(writes.length, 2)
  handle.metadata = writes[1].metadata
  notify()
  writes[1].resolve(true)
  await Promise.resolve()
  for (let i = 0; i < 100; i += 1) notify()
  assert.equal(writes.length, 2, 'the replicas converge without a feedback loop')
  assert.equal(extras.getSnapshot()[1].projectLabel, 'Finished')

  // A new native lifecycle operation is not an echo of our ready write.
  handle.metadata = { electronPersistentTab: { kind: 'project' },
    radius: { tabExtras: { projectPath: '/worktree', worktreeStatus: 'creating' } } }
  notify()
  assert.equal(extras.getSnapshot()[1].worktreeStatus, 'creating', 'legitimate retries remain possible')
  assert.equal(writes.length, 2)

  // Completing a later native operation may revisit our earlier value. A
  // consumed echo must not suppress that independent lifecycle transition.
  handle.metadata = writes[1].metadata
  notify()
  assert.equal(extras.getSnapshot()[1].worktreeStatus, 'ready')
  handle.metadata = { radius: { tabExtras: { projectPath: '/worktree', worktreeStatus: 'creating' } } }
  notify()
  extras.publish({ 1: { projectPath: '/worktree', worktreeStatus: 'ready', projectLabel: 'Finished' } })
  assert.equal(writes.length, 3, 'a previously accepted payload can be written again after an external change')
  service.release(owner)
})

test('a failed native metadata write permits a later reconciliation to retry', async () => {
  const extras = extrasSource({ 1: { projectPath: '/worktree' } })
  let writes = 0
  const handle = {
    id: 1, isDestroyed: false, metadata: {}, setMetadata: () => true,
    setMetadataAsync: async () => { writes += 1; return false },
  }
  const source = {
    getSnapshot: () => ({ tabs: [{ tabId: 1, metadata: {}, pinned: false }], tabGroups: [], getWebContentsById: () => handle } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: () => () => {},
  }
  const owner = {}
  const manager = { updateObservedState: () => {} }
  const service = new RendererTabMetadataSyncService({ extras })
  service.bind(owner, source, manager)
  await Promise.resolve()
  assert.equal(writes, 1, 'failure must not spin an immediate retry loop')
  service.bind(owner, source, manager)
  await Promise.resolve()
  assert.equal(writes, 2)
  service.release(owner)
})

test('new split workspace survives profile bootstrap before a persistent tab id exists', () => {
  const extras = extrasSource({ 1: { profileId: 'profile' } })
  const workspace = { profileId: 'profile', projectPath: '/repo/worktree', projectLabel: 'Worktree',
    workspaceKind: 'worktree' as const, workspaceId: 'worktree-1', sourceProjectPath: '/repo',
    persistenceRootPath: '/repo/worktree' }
  const metadata = { electronPersistentTab: { kind: 'project' }, radius: { tabExtras: workspace } }
  let writes = 0
  const handle = { id: 1, isDestroyed: false, metadata,
    setMetadata: () => { writes++; return true } }
  const source = {
    getSnapshot: () => ({ tabs: [{ tabId: 1, pinned: false, metadata }], tabGroups: [],
      getWebContentsById: () => handle } as unknown as NativeBrowserShellTabsSourceSnapshot),
    subscribe: () => () => {},
  }
  const service = new RendererTabMetadataSyncService({ extras, warn: () => {} })
  const owner = {}
  const events: unknown[] = []
  const restore = setChatDeliveryReporter((stage, context) => events.push({ stage, context }))
  try {
    service.bind(owner, source, { updateObservedState: () => {} })
    assert.deepEqual(extras.getSnapshot()[1], workspace)
    assert.equal(writes, 0, 'must not overwrite the native creation seed with profile-only extras')
    assert.deepEqual(events, [{ stage: 'workspace.resolved', context: { browserTabId: 1,
      entryPoint: 'tab-metadata-sync', workspaceSource: 'native', workspaceKind: 'worktree',
      reason: 'initial-workspace-seed', metadataMatches: true } }])
  } finally { service.release(owner); restore() }
})
