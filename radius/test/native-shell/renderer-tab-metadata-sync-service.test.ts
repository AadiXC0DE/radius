import assert from 'node:assert/strict'
import test from 'node:test'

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
  assert.equal(observed.length, 1)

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
    setMetadataAsync: async () => true,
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

  assert.equal(observedHandleIds.filter((id) => id === 1).length, 1)
  assert.equal(observedHandleIds.some((id) => id === 2), true)
  assert.equal(service.release(owner), true)
})
