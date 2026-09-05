import { describe, expect, it } from 'vitest'

import { createAgentItemAnimationState } from '../useAgentItemAnimationState'

describe('agent item entrance policy', () => {
  const existing = { kind: 'assistant', key: 'existing', segmentId: 'existing-segment' }
  const hidden = { kind: 'tool', key: 'hidden', callId: 'hidden-call' }
  const fresh = { kind: 'assistant', key: 'fresh', segmentId: 'fresh-segment' }

  it('settles initial content and items first received while suspended', () => {
    const state = createAgentItemAnimationState()
    state.update([{ items: [existing] }], false)
    expect(state.shouldAnimate(existing)).toBe(false)
    state.update([{ items: [existing] }], true)
    state.update([{ items: [existing, hidden] }], true)
    expect(state.shouldAnimate(hidden)).toBe(false)
    state.update([{ items: [existing, hidden] }], false)
    expect(state.shouldAnimate(existing)).toBe(false)
    expect(state.shouldAnimate(hidden)).toBe(false)
    state.update([{ items: [existing, hidden, fresh] }], false)
    expect(state.shouldAnimate(fresh)).toBe(true)
    state.remember(fresh)
    expect(state.shouldAnimate({ ...fresh, key: 'different-run-key' })).toBe(false)
  })

  it('recognizes nested tools when exploration groups split or re-key', () => {
    const state = createAgentItemAnimationState()
    state.update([{ items: [{ kind: 'interleaved-explore', key: 'old-group', items: [hidden] }] }], false)
    expect(state.shouldAnimate(hidden)).toBe(false)
    expect(state.shouldAnimate({ kind: 'interleaved-explore', key: 'new-group', items: [hidden] })).toBe(false)
  })

  it('does not scan the transcript on foreground deltas or repeated hidden updates', () => {
    const state = createAgentItemAnimationState()
    const unreadableRuns = [{ get items(): never { throw new Error('Unexpected transcript scan') } }]
    state.update([], false)
    state.update(unreadableRuns, false)
    state.update([], true)
    state.update(unreadableRuns, true)
  })

  it('keeps settled identities local to one transcript', () => {
    const first = createAgentItemAnimationState()
    const second = createAgentItemAnimationState()
    first.update([{ items: [existing] }], false)
    second.update([], false)
    expect(second.shouldAnimate(existing)).toBe(true)
  })

  it('stops admitting entrance animations when its bounded identity budget is full', () => {
    const state = createAgentItemAnimationState()
    state.update([], false)
    for (let index = 0; index < 20_000; index += 1) {
      state.remember({ kind: 'tool', callId: String(index) })
    }
    expect(state.shouldAnimate(fresh)).toBe(false)
    state.remember(fresh)
    expect(state.shouldAnimate({ kind: 'tool', callId: '0' })).toBe(false)
  })
})
