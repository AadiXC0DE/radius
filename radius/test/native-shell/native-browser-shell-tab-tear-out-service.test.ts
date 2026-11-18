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

test('release drains final pointer before transfer, without consulting obsolete split targets', async () => {
  const calls: string[] = [], allocation = deferred<{ previewSessionId: string }>()
  const service = new NativeBrowserShellTabTearOutService()
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: () => allocation.promise,
    updateTabTearOutPreview: async (_id, point) => { calls.push(`pointer:${point.x}`) },
    cancelTabTearOutPreview: async () => { calls.push('cancel') },
    commitTabTearOut: async () => { calls.push('transfer') },
  }
  const begin = service.handle(intent('begin', 0), actions)
  const update = service.handle(intent('update', 1), actions)
  const commit = service.handle(intent('commit', 2, { pointer: { x: 999, y: 200 } }), actions)
  allocation.resolve({ previewSessionId: 'p' })
  await Promise.all([begin, update, commit])
  assert.deepEqual(calls, ['pointer:999', 'transfer'])
})

test('disposal during final pointer delivery cannot transfer a retired operation', async () => {
  const delivery = deferred<void>(), started = deferred<void>()
  const service = new NativeBrowserShellTabTearOutService()
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: async () => ({ previewSessionId: 'p' }),
    updateTabTearOutPreview: async () => { started.resolve(); await delivery.promise },
    cancelTabTearOutPreview: async () => {},
    commitTabTearOut: async () => { assert.fail('retired operation') },
  }
  await service.handle(intent('begin', 0), actions)
  const commit = service.handle(intent('commit', 1), actions)
  await started.promise; service.dispose(); delivery.resolve()
  assert.equal((await commit).status, 'rejected')
})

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
  assert.equal(stale.status, 'accepted')
  assert.deepEqual(updatePointers, [{ x: 402, y: 180 }])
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

test('retired allocations absorb late samples without reopening or accepting another tab', async () => {
  let allocations = 0
  const service = new NativeBrowserShellTabTearOutService()
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: async () => { allocations += 1; return null },
    updateTabTearOutPreview: async () => { assert.fail('retired preview') },
    cancelTabTearOutPreview: async () => { assert.fail('retired preview') },
    commitTabTearOut: async () => { assert.fail('retired preview') },
  }
  assert.equal((await service.handle(intent('begin', 0), actions)).status, 'accepted')
  for (const phase of ['update', 'commit', 'begin'] as const) {
    assert.equal((await service.handle(intent(phase, 2), actions)).status, 'accepted')
    assert.equal((await service.handle(intent(phase, 3, { tabId: 999 }), actions)).status, 'rejected')
  }
  assert.equal(allocations, 1)
  assert.equal((await service.handle(intent('update', 4, { operationId: 'unknown' }), actions)).status, 'rejected')
})

test('failed preview allocation with buffered motion cannot endlessly reschedule updates', async () => {
  const allocation = deferred<null>()
  const service = new NativeBrowserShellTabTearOutService()
  const actions: NativeBrowserShellTabTearOutActions = {
    beginTabTearOutPreview: () => allocation.promise,
    updateTabTearOutPreview: async () => { assert.fail('no preview was allocated') },
    cancelTabTearOutPreview: async () => {},
    commitTabTearOut: async () => { assert.fail('no preview was allocated') },
  }
  const begin = service.handle(intent('begin', 0), actions)
  const update = service.handle(intent('update', 1), actions)
  const rejected = Promise.all([
    assert.rejects(begin, /preview unavailable/),
    assert.rejects(update, /preview unavailable/),
  ])
  allocation.reject(new Error('preview unavailable'))
  await rejected
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal((await service.handle(intent('commit', 2), actions)).status, 'rejected')
})
