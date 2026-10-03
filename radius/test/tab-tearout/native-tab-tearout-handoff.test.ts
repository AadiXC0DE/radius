import assert from 'node:assert/strict'
import test from 'node:test'
import { handoffNativeTabTearOutPreview, returnNativeTabTearOutPreview, updateNativeTabTearOutMorph, updateNativeTabDragPreview } from '../../src/main/features/tabs/native-tab-tearout-handoff.ts'

const geometry = { pointer: { x: 600, y: 300 }, tabRect: { x: 480, y: 284, width: 248, height: 34 } }

test('sidebar reorder keeps split targets but never claims or shows the floating row', () => {
  const calls: unknown[] = []
  const state: { nativePreviewClaimed?: boolean } = {}
  const preview = {
    isPreviewReady: () => true,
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
  assert.equal(state.nativePreviewClaimed, undefined)
})

test('first detach refreshes the changed row then claims once; return and relift reuse the session', () => {
  const calls: string[] = []
  const state: { nativePreviewClaimed?: boolean } = {}
  const captured = { ...geometry, tabSnapshotDataUrl: 'data:image/png;base64,updated-row' }
  const preview = {
    isPreviewReady: () => true,
    updatePreview: (_id: string, payload: { tabSnapshotDataUrl?: string }) => {
      calls.push(payload.tabSnapshotDataUrl ? 'refresh' : 'position'); return true
    },
    beginLift: () => { calls.push('lift'); return true },
    returnToDockedReplica: () => { calls.push('return'); return true },
  }
  const source = (action: 'capture' | 'claim' | 'release') => { calls.push(action); return captured }
  assert.equal(updateNativeTabDragPreview('p', state, preview, geometry, source), true)
  assert.equal(state.nativePreviewClaimed, true)
  assert.deepEqual(calls, ['capture', 'refresh', 'claim', 'position', 'lift'])
  assert.equal(updateNativeTabDragPreview('p', state, preview, geometry, source), false)
  updateNativeTabDragPreview('p', state, preview, { ...geometry, docked: true }, source)
  updateNativeTabDragPreview('p', state, preview, geometry, source)
  assert.deepEqual(calls.slice(5), ['return', 'position', 'lift'])
})

test('failed first handoff does not mark the preview claimed', () => {
  for (const failure of ['capture', 'lift']) {
    const calls: string[] = []
    const state: { nativePreviewClaimed?: boolean } = {}
    assert.throws(() => updateNativeTabDragPreview('p', state, {
      isPreviewReady: () => true, updatePreview: () => true,
      beginLift: () => false, returnToDockedReplica: () => true,
    }, geometry, action => {
      calls.push(action)
      return failure === 'capture' ? null : { ...geometry, tabSnapshotDataUrl: 'row' }
    }))
    assert.equal(state.nativePreviewClaimed, undefined)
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

test('re-entry morphs only once; re-lift retargets without a geometry jump', () => {
  const calls: unknown[] = []
  const state = {}
  const preview = {
    returnToDockedReplica: (_id: string, payload: unknown) => { calls.push(['return', payload]); return true },
    updatePreview: (_id: string, payload: unknown) => { calls.push(['update', payload]); return true },
    beginLift: () => { calls.push(['lift']); return true },
  }
  assert.equal(updateNativeTabTearOutMorph('p', state, preview, geometry), false)
  for (let i = 0; i < 2; i++) assert.equal(updateNativeTabTearOutMorph('p', state, preview, { ...geometry, docked: true }), true)
  assert.equal(updateNativeTabTearOutMorph('p', state, preview, geometry), true)
  assert.equal(updateNativeTabTearOutMorph('p', state, preview, geometry), false)
  assert.deepEqual(calls, [
    ['return', { bounds: geometry.tabRect, alphaOverride: 1 }],
    ['update', { bounds: geometry.tabRect, pointer: geometry.pointer, tabRect: geometry.tabRect, alphaOverride: 1 }],
    ['update', { pointer: geometry.pointer }], ['lift'],
  ])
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
