import assert from 'node:assert/strict'
import test from 'node:test'
import { handoffNativeTabTearOutPreview, returnNativeTabTearOutPreview, updateNativeTabDragPreview, type NativeTabDragState } from '../../src/main/features/tabs/native-tab-tearout-handoff.ts'

const geometry = { pointer: { x: 600, y: 300 }, tabRect: { x: 480, y: 284, width: 248, height: 34 } }

test('sidebar reorder never claims or shows the floating row', () => {
  const calls: unknown[] = []
  const state: NativeTabDragState = {}
  const preview = {
    isPreviewReady: () => true, isPreviewSettled: () => false,
    updatePreview: (_id: string, payload: unknown) => { calls.push(payload); return true },
    beginLift: () => { assert.fail('reordering cannot lift') },
    returnToDockedReplica: () => { assert.fail('reordering has no floating row to return') },
  }
  for (let y = 300; y < 305; y++) {
    const current = { ...geometry, docked: true, pointer: { x: 30, y } }
    assert.equal(updateNativeTabDragPreview('p', state, preview, current,
      () => { assert.fail('reordering cannot capture/claim/release the source') }), true)
    assert.deepEqual(calls.at(-1), {
      bounds: geometry.tabRect, pointer: current.pointer, tabRect: geometry.tabRect, alphaOverride: 0,
    })
  }
  assert.equal(state.nativePresentation, undefined)
})

test('first detach refreshes the changed row then claims once; return and relift reuse the session', () => {
  const calls: string[] = []
  const state: NativeTabDragState = {}
  const captured = { ...geometry, docked: true, tabSnapshotDataUrl: 'data:image/png;base64,updated-row', tabCornerRadius: 11 }
  const preview = {
    isPreviewReady: () => true, isPreviewSettled: () => false,
    updatePreview: (_id: string, payload: { tabSnapshotDataUrl?: string; nativeTabGlassCornerRadius?: number }) => {
      if (payload.tabSnapshotDataUrl) assert.equal(payload.nativeTabGlassCornerRadius, 11)
      calls.push(payload.tabSnapshotDataUrl ? 'refresh' : 'position'); return true
    },
    beginLift: () => { calls.push('lift'); return true },
    returnToDockedReplica: () => { calls.push('return'); return true },
  }
  const source = (action: 'capture' | 'claim' | 'release' | 'position') => { calls.push(action); return captured }
  assert.equal(updateNativeTabDragPreview('p', state, preview, geometry, source), false,
    'the first floating sample must continue into destination resolution')
  assert.equal(state.nativePresentation, 'floating')
  assert.deepEqual(calls, ['capture', 'refresh', 'claim', 'position', 'lift'])
  assert.equal(updateNativeTabDragPreview('p', state, preview, geometry, source), false)
  updateNativeTabDragPreview('p', state, preview, { ...geometry, docked: true }, source)
  updateNativeTabDragPreview('p', state, preview, geometry, source)
  assert.deepEqual(calls.slice(5), ['position', 'return', 'release', 'capture', 'refresh', 'claim', 'position', 'lift'])
})

test('haptics follow successful handoffs, not repeated samples or rejected returns', () => {
  const state: NativeTabDragState = {}
  let pulses = 0, docked = false, rejectReturn = false
  const source = (action: string) => action === 'release' && rejectReturn ? null
    : { ...geometry, docked, tabSnapshotDataUrl: 'row' }
  const preview = { isPreviewReady: () => true, updatePreview: () => true,
    beginLift: () => true, returnToDockedReplica: () => true,
    performHapticFeedback: () => { pulses++ } }
  updateNativeTabDragPreview('p', state, preview, source('position')!, source)
  updateNativeTabDragPreview('p', state, preview, source('position')!, source)
  assert.equal(pulses, 1)
  docked = true; rejectReturn = true
  updateNativeTabDragPreview('p', state, preview, source('position')!, source)
  assert.equal(pulses, 1)
  rejectReturn = false
  updateNativeTabDragPreview('p', state, preview, source('position')!, source)
  updateNativeTabDragPreview('p', state, preview, source('position')!, source)
  assert.equal(pulses, 2)
})

test('failed first handoff does not mark the preview claimed', () => {
  for (const failure of ['capture', 'lift']) {
    const calls: string[] = []
    const state: NativeTabDragState = {}
    assert.throws(() => updateNativeTabDragPreview('p', state, {
      isPreviewReady: () => true, updatePreview: () => true,
      beginLift: () => false, returnToDockedReplica: () => true,
    }, geometry, action => {
      calls.push(action)
      return failure === 'capture' ? null : { ...geometry, tabSnapshotDataUrl: 'row' }
    }))
    assert.equal(state.nativePresentation, undefined)
    assert.deepEqual(calls, failure === 'capture' ? ['capture'] : ['capture', 'claim', 'release'])
  }
})

test('ending a reorder-only session retires targets without flashing a row replica', async () => {
  const calls: string[] = []
  await returnNativeTabTearOutPreview('p', {
    returnToDockedReplica: () => { assert.fail('must not reveal hidden preview') },
    isPreviewReady: () => { assert.fail('no morph to wait for') },
    isPreviewSettled: () => { assert.fail('no morph to wait for') },
    endPreview: (_id, immediate) => { assert.equal(immediate, true); calls.push('end'); return true },
  }, action => { calls.push(action); return geometry }, false)
  assert.deepEqual(calls, ['release', 'end'])
})

test('return keeps the row hidden until the morph is settled and releases before retiring the replica', async () => {
  const calls: string[] = []
  let settled = false
  const completion = returnNativeTabTearOutPreview('preview', {
    returnToDockedReplica: (id, payload) => {
      assert.equal(id, 'preview')
      assert.deepEqual(payload, { bounds: geometry.tabRect, alphaOverride: 1 })
      calls.push('morph'); return true
    },
    isPreviewReady: () => true,
    isPreviewSettled: () => settled,
    endPreview: (_id, immediate) => { assert.equal(immediate, true); calls.push('end'); return true },
  }, action => { calls.push(action); return geometry })
  assert.deepEqual(calls, ['position', 'morph'])
  settled = true
  await completion
  assert.deepEqual(calls, ['position', 'morph', 'release', 'end'])
})

test('missing source or disappearing preview cannot leave the original row hidden', async () => {
  for (const hasSource of [false, true]) {
    const calls: string[] = []
    await returnNativeTabTearOutPreview('preview', {
      returnToDockedReplica: () => true,
      isPreviewReady: () => false,
      isPreviewSettled: () => false,
      endPreview: () => { calls.push('end'); return true },
    }, action => { calls.push(action); return hasSource ? geometry : null })
    assert.deepEqual(calls, ['position', 'release', 'end'])
  }
})

test('a failed source release still retires the floating panel', async () => {
  let ended = false
  await assert.rejects(returnNativeTabTearOutPreview('preview', {
    returnToDockedReplica: () => false,
    isPreviewReady: () => false,
    isPreviewSettled: () => false,
    endPreview: () => { ended = true; return true },
  }, action => {
    if (action === 'release') throw new Error('source closed')
    return geometry
  }), /source closed/)
  assert.equal(ended, true)
})

test('ready native panel claims the live row and lifts synchronously from its exact position', () => {
  const calls: string[] = []
  const result = handoffNativeTabTearOutPreview('preview', {
    isPreviewReady: () => { calls.push('ready'); return true },
    updatePreview: (id, payload) => {
      assert.equal(id, 'preview')
      assert.deepEqual(payload, { bounds: geometry.tabRect, pointer: geometry.pointer, alphaOverride: 0 })
      calls.push('position-hidden')
      return true
    },
    beginLift: () => { calls.push('lift'); return true },
  }, (action) => { calls.push(action); return geometry })
  assert.equal(result, geometry)
  assert.deepEqual(calls, ['ready', 'claim', 'position-hidden', 'lift'])
})

test('not-ready or stale sessions cannot hide the source or show a floating preview', () => {
  for (const ready of [false, true]) {
    const calls: string[] = []
    assert.throws(() => handoffNativeTabTearOutPreview('preview', {
      isPreviewReady: () => ready,
      updatePreview: () => { assert.fail('must not position') },
      beginLift: () => { assert.fail('must not show') },
    }, (action) => { calls.push(action); return null }))
    assert.deepEqual(calls, ready ? ['claim'] : [])
  }
})

test('position or lift failure releases only the claimed native operation', () => {
  for (const failure of ['position', 'lift', 'throw']) {
    const calls: string[] = []
    assert.throws(() => handoffNativeTabTearOutPreview('preview', {
      isPreviewReady: () => true,
      updatePreview: () => {
        if (failure === 'throw') throw Error('native failure')
        return failure !== 'position'
      },
      beginLift: () => false,
    }, (action) => { calls.push(action); return geometry }))
    assert.deepEqual(calls, ['claim', 'release'])
  }
})

function sidebarReturnFixture() {
  const state: NativeTabDragState = { nativePresentation: 'floating' }
  const calls: string[] = []
  let docked = true
  const preview = {
    isPreviewReady: () => true,
    isPreviewSettled: () => { assert.fail('glass must not wait for the spring') },
    updatePreview: (_id: string, payload: { alphaOverride?: number }) => {
      calls.push(payload.alphaOverride === 0 ? 'hide' : 'show')
      return true
    },
    beginLift: () => { calls.push('lift'); return true },
    returnToDockedReplica: (_id: string, payload: { alphaOverride?: number }) => {
      assert.equal(payload.alphaOverride, 0, 'return must hide and reset the replica immediately')
      calls.push('return-hidden'); return true
    },
  }
  const source = (action: 'capture' | 'claim' | 'release' | 'position') => {
    calls.push(action)
    return { ...geometry, docked, tabSnapshotDataUrl: 'fresh-foreground', tabCornerRadius: 12 }
  }
  return { state, calls, preview, source, detach: () => { docked = false } }
}

test('first re-entry sample returns full glass synchronously without waiting for the spring', () => {
  const f = sidebarReturnFixture()
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, f.source)
  assert.deepEqual(f.calls, ['position', 'return-hidden', 'release'])
  assert.equal(f.state.nativePresentation, 'source')
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, f.source)
  assert.equal(f.calls.at(-1), 'hide')
  assert.equal(f.calls.filter(c => c === 'release').length, 1)
  f.detach()
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: false }, f.source)
  assert.equal(f.state.nativePresentation, 'floating')
  assert.deepEqual(f.calls.slice(-5), ['capture', 'hide', 'claim', 'hide', 'lift'])
})

test('failed native return keeps ownership and retries on the next sample', () => {
  const f = sidebarReturnFixture()
  const original = f.preview.returnToDockedReplica
  f.preview.returnToDockedReplica = () => false
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, f.source)
  assert.equal(f.state.nativePresentation, 'floating')
  assert.equal(f.calls.includes('release'), false)
  f.preview.returnToDockedReplica = original
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, f.source)
  assert.equal(f.state.nativePresentation, 'source')
})

test('closed or no-longer-docked source cannot hide the floating preview', () => {
  for (const source of [() => null, () => ({ ...geometry, docked: false })]) {
    const f = sidebarReturnFixture()
    updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, source)
    assert.equal(f.state.nativePresentation, 'floating')
    assert.deepEqual(f.calls, [])
  }
})

test('a rejected source release restores the floating preview', () => {
  const f = sidebarReturnFixture()
  updateNativeTabDragPreview('p', f.state, f.preview, { ...geometry, docked: true }, action => {
    if (action === 'release') { f.calls.push(action); return null }
    return f.source(action)
  })
  assert.equal(f.state.nativePresentation, 'floating-docked')
  assert.deepEqual(f.calls, ['position', 'return-hidden', 'release', 'show'])
})

test('mouse-up already inside the sidebar also returns glass without a spring wait', async () => {
  const calls: string[] = []
  await returnNativeTabTearOutPreview('p', {
    returnToDockedReplica: (_id, payload) => {
      assert.equal(payload.alphaOverride, 0)
      calls.push('return-hidden'); return true
    },
    isPreviewReady: () => { assert.fail('no readiness polling on re-entry') },
    isPreviewSettled: () => { assert.fail('no spring wait on re-entry') },
    endPreview: () => { calls.push('end'); return true },
  }, action => { calls.push(action); return { ...geometry, docked: true } })
  assert.deepEqual(calls, ['position', 'return-hidden', 'release', 'end'])
})

test('re-entry samples the visible preview before hiding it and gives that frame to native glass', () => {
  const f = sidebarReturnFixture()
  const visible = { x: 330, y: 240, width: 210, height: 140 }
  const preview = { ...f.preview, getPreviewBounds: () => { f.calls.push('sample'); return visible } }
  updateNativeTabDragPreview('p', f.state, preview, { ...geometry, docked: true }, (action, returnFromRect) => {
    if (action === 'release') assert.deepEqual(returnFromRect, visible)
    return f.source(action)
  })
  assert.deepEqual(f.calls, ['position', 'sample', 'return-hidden', 'release'])
  assert.equal(f.state.nativePresentation, 'source', 'glass ownership returns without waiting for motion')
})
