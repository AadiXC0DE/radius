import assert from 'node:assert/strict'
import test from 'node:test'

import {
  NativeBrowserShellTabTearOutService,
  type NativeBrowserShellTabTearOutActions,
} from '../../src/renderer/features/native-shell/native-browser-shell-tab-tear-out-service.ts'
import {
  NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
  type NativeBrowserShellIntent,
} from '../../src/shared/native-shell/contracts.ts'

type TearOutIntent = Extract<NativeBrowserShellIntent, { action: 'tab-tear-out' }>

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function intent(
  phase: TearOutIntent['phase'],
  sequence: number,
  overrides: Partial<TearOutIntent> = {},
): TearOutIntent {
  return {
    protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION,
    commandId: `tear-out-${phase}-${sequence}`,
    sourceRevision: 1,
    sourceNativeRevision: 2,
    sourceNativeLayoutRevision: 3,
    shellId: 'native-tear-out-test',
    action: 'tab-tear-out',
    operationId: 'operation-1',
    tabId: 11,
    sequence,
    phase,
    pointer: { x: 400 + sequence, y: 180 },
    tabRect: { x: 20, y: 96, width: 210, height: 34 },
    ...overrides,
  }
}

test('native tear-out buffers the AppKit stream until preview allocation completes', async () => {
  const preview = deferred<{ previewSessionId: string; windowId: number } | null>()
  const calls: Array<{ type: string; pointer?: { x: number; y: number } }> = []
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: async (_tabId, pointer, _rect, options) => {
      assert.equal(options?.nativeDragOperationId, 'operation-1')
      assert.equal(options?.initialPhase, 'reordering')
      calls.push({ type: 'begin', pointer })
      return preview.promise
    },
    updateTabTearOutPreview: async (_previewSessionId, pointer) => {
      calls.push({ type: 'update', pointer })
    },
    cancelTabTearOutPreview: async () => {
      calls.push({ type: 'cancel' })
    },
    commitTabTearOut: async () => {
      calls.push({ type: 'commit' })
    },
  }
  const service = new NativeBrowserShellTabTearOutService()

  const begin = service.handle(intent('begin', 0), actions)
  const update = service.handle(intent('update', 1), actions)
  const commit = service.handle(intent('commit', 2), actions)
  preview.resolve({ previewSessionId: 'preview-1', windowId: 9 })

  assert.equal((await begin).status, 'accepted')
  assert.equal((await update).status, 'accepted')
  assert.equal((await commit).status, 'accepted')
  assert.deepEqual(calls, [
    { type: 'begin', pointer: { x: 400, y: 180 } },
    { type: 'update', pointer: { x: 402, y: 180 } },
    { type: 'commit' },
  ])
})

test('native tear-out coalesces pending updates and morphs home on final cancellation', async () => {
  const preview = deferred<{ previewSessionId: string; windowId: number } | null>()
  const updatePointers: Array<{ x: number; y: number }> = []
  const cancellations: Array<{ previewSessionId: string; mode?: 'cancel' | 'discard' }> = []
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: async () => preview.promise,
    updateTabTearOutPreview: async (_previewSessionId, pointer) => {
      updatePointers.push(pointer)
    },
    cancelTabTearOutPreview: async (previewSessionId, options) => {
      cancellations.push({ previewSessionId, mode: options?.mode })
    },
    commitTabTearOut: async () => {},
  }
  const service = new NativeBrowserShellTabTearOutService()

  const begin = service.handle(intent('begin', 0), actions)
  const firstUpdate = service.handle(intent('update', 1), actions)
  const latestUpdate = service.handle(intent('update', 2), actions)
  preview.resolve({ previewSessionId: 'preview-2', windowId: 10 })

  assert.equal((await begin).status, 'accepted')
  assert.equal((await firstUpdate).status, 'accepted')
  assert.equal((await latestUpdate).status, 'accepted')
  assert.deepEqual(updatePointers, [{ x: 402, y: 180 }])

  const cancelled = await service.handle(intent('cancel', 3), actions)
  assert.equal(cancelled.status, 'accepted')
  assert.deepEqual(cancellations, [{ previewSessionId: 'preview-2', mode: 'cancel' }])

  const stale = await service.handle(intent('update', 2), actions)
  assert.equal(stale.status, 'rejected')
})

test('disposing the native shell tears down an allocated preview without committing', async () => {
  const calls: string[] = []
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: async () => ({ previewSessionId: 'preview-3', windowId: 12 }),
    updateTabTearOutPreview: async () => {},
    cancelTabTearOutPreview: async (_previewSessionId, options) => {
      calls.push(options?.mode ?? 'cancel')
    },
    commitTabTearOut: async () => {
      calls.push('commit')
    },
  }
  const service = new NativeBrowserShellTabTearOutService()

  assert.equal((await service.handle(intent('begin', 0), actions)).status, 'accepted')
  service.dispose()
  await Promise.resolve()
  await Promise.resolve()

  assert.deepEqual(calls, ['discard'])
})

test('a sidebar drag cancelled before preview allocation does not report a failed tear-out', async () => {
  const preview = deferred<{ previewSessionId: string; windowId: number } | null>()
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: () => preview.promise,
    updateTabTearOutPreview: async () => { assert.fail('cancelled allocation has no preview') },
    cancelTabTearOutPreview: async () => { assert.fail('nothing was allocated') },
    commitTabTearOut: async () => { assert.fail('reorder must not detach') },
  }
  const service = new NativeBrowserShellTabTearOutService()
  const begin = service.handle(intent('begin', 0), actions)
  const cancel = service.handle(intent('cancel', 1), actions)
  preview.reject(new Error('The native tab drag ended before its preview was prepared'))
  assert.equal((await begin).status, 'accepted')
  assert.equal((await cancel).status, 'accepted')
})
