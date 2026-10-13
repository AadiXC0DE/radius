import assert from 'node:assert/strict'
import test from 'node:test'
import { invokeRadiusCoreBrowserShellPath } from '../../src/renderer/features/radius-core-surfaces/host-api-dispatch'

function fixture(t: test.TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const handles = new Map<number, EventTarget>()
  const starts: unknown[] = [], stops: unknown[] = []
  let pending: ((result: unknown) => void) | undefined
  let deferred = false
  const result = { success: true, snapshot: { id: 'shared-pty' } }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    webContents: { fromId: (id: number) => {
      if (!handles.has(id)) handles.set(id, new EventTarget())
      return handles.get(id)
    } },
    browserShell: { terminal: {
      start: async (request: unknown) => {
        starts.push(request)
        if (deferred) return new Promise(resolve => { pending = resolve })
        return result
      },
      stop: async (request: unknown) => { stops.push(request); return { success: true } },
    } },
  } })
  t.after(() => {
    for (const handle of handles.values()) handle.dispatchEvent(new Event('destroyed'))
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  })
  const scope = (id: number) => ({ chatConversationId: null, surfaceId: `radius-core:${id}`, webContentsId: id })
  const navigate = (id: number, details: Record<string, boolean>) => {
    handles.get(id)!.dispatchEvent(Object.assign(new Event('did-start-navigation'), details))
  }
  return { starts, stops, scope, navigate, handles, defer: () => { deferred = true }, complete: () => pending!(result) }
}

test('forwarded terminal leases follow the internal document rather than its surviving host', async t => {
  for (const kind of ['reload', 'crash', 'destroy']) await t.test(kind, async t => {
    const f = fixture(t)
    await invokeRadiusCoreBrowserShellPath('terminal.start', [{ ownerId: 'view' }], f.scope(1))
    await invokeRadiusCoreBrowserShellPath('terminal.start', [{ ownerId: 'view' }], f.scope(2))
    f.navigate(1, { isMainFrame: false, isSameDocument: false })
    f.navigate(1, { isMainFrame: true, isSameDocument: true })
    f.navigate(1, { isMainFrame: true, isInPlace: true })
    assert.deepEqual(f.stops, [])
    f.navigate(1, { isMainFrame: true, isSameDocument: false })
    f.handles.get(1)!.dispatchEvent(new Event('did-navigate-in-page'))
    assert.deepEqual(f.stops, [], 'navigation requests and same-document commits retain the lease')
    if (kind === 'reload') f.handles.get(1)!.dispatchEvent(new Event('did-navigate'))
    else f.handles.get(1)!.dispatchEvent(new Event(kind === 'crash' ? 'render-process-gone' : 'destroyed'))
    assert.deepEqual(f.stops, [{ terminalId: 'shared-pty', ownerId: 'radius-core:1:view' }])
    await invokeRadiusCoreBrowserShellPath('terminal.start', [{ ownerId: 'replacement' }], f.scope(1))
    await invokeRadiusCoreBrowserShellPath('terminal.stop', [{ terminalId: 'shared-pty', ownerId: 'replacement' }], f.scope(1))
    f.handles.get(1)!.dispatchEvent(new Event('destroyed'))
    assert.equal(f.stops.length, 2, 'explicitly stopped owners must not be released a second time')
    f.handles.get(2)!.dispatchEvent(new Event('destroyed'))
    assert.deepEqual(f.stops.at(-1), { terminalId: 'shared-pty', ownerId: 'radius-core:2:view' })
  })
})

test('a terminal start completed after document replacement releases its late lease', async t => {
  const f = fixture(t)
  f.defer()
  const start = invokeRadiusCoreBrowserShellPath('terminal.start', [{ ownerId: 'old' }], f.scope(3))
  f.handles.get(3)!.dispatchEvent(new Event('did-navigate'))
  assert.equal(f.stops.length, 0)
  f.complete()
  await start
  assert.deepEqual(f.stops, [{ terminalId: 'shared-pty', ownerId: 'radius-core:3:old' }])
})
