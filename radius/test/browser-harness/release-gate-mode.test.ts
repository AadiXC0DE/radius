import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyCheckpointToReleaseGuard,
  installReleaseGate,
  resolveReleaseGateMode,
  type ReleaseGuardState,
} from '../../src/main/features/browser-harness/user-runtime/release-gate.ts'

function freshGuard(): ReleaseGuardState {
  return { decisiveFailed: false, releaseDeferred: false, decisivePassed: false, gateSatisfied: false }
}

function gatedTabs(mode: 'full' | 'veto-only' | 'off', releaseGuard: ReleaseGuardState) {
  const calls: unknown[] = []
  const tabs: Record<string, unknown> & { release?: (input?: unknown) => Promise<unknown> } = {
    release: async (input?: unknown) => { calls.push(input); return { ok: true, released: true } },
  }
  installReleaseGate({ tabs, releaseGuard, mode })
  const release = tabs.release as (input?: unknown) => Promise<Record<string, unknown>>
  return { release, calls }
}

test('resolveReleaseGateMode defaults to off and honours explicit values', () => {
  assert.equal(resolveReleaseGateMode({}), 'off')
  assert.equal(resolveReleaseGateMode({ RADIUS_HARNESS_RELEASE_GATE: 'full' }), 'full')
  assert.equal(resolveReleaseGateMode({ RADIUS_HARNESS_RELEASE_GATE: ' OFF ' }), 'off')
  assert.equal(resolveReleaseGateMode({ RADIUS_HARNESS_RELEASE_GATE: 'bogus' }), 'off')
})

test('full mode defers the first release unconditionally, then releases', async () => {
  const guard = freshGuard()
  const { release, calls } = gatedTabs('full', guard)
  const first = await release({ tabId: 1 })
  assert.equal(first.releaseDeferred, true)
  assert.match(String(first.reason), /NOT released/)
  assert.equal(calls.length, 0)
  const second = await release({ tabId: 1 })
  assert.equal(second.released, true)
  assert.equal(calls.length, 1)
})

test('veto-only mode releases immediately when no decisive checkpoint is red', async () => {
  const guard = freshGuard()
  const { release, calls } = gatedTabs('veto-only', guard)
  const first = await release({ tabId: 1 })
  assert.equal(first.released, true)
  assert.equal(calls.length, 1)
  assert.equal(guard.gateSatisfied, true)
})

test('veto-only mode still vetoes once while a decisive checkpoint stands red', async () => {
  const guard = freshGuard()
  applyCheckpointToReleaseGuard(guard, { claim: 'x', ok: false, decisive: true } as never)
  const { release, calls } = gatedTabs('veto-only', guard)
  const first = await release({ tabId: 1 })
  assert.equal(first.releaseDeferred, true)
  assert.match(String(first.reason), /decisive checkpoint failed/)
  assert.equal(calls.length, 0)
  const second = await release({ tabId: 1 })
  assert.equal(second.released, true)
  assert.equal(calls.length, 1)
})

test('a green decisive checkpoint stands the veto down before the release', async () => {
  const guard = freshGuard()
  applyCheckpointToReleaseGuard(guard, { claim: 'x', ok: false, decisive: true } as never)
  applyCheckpointToReleaseGuard(guard, { claim: 'x', ok: true, decisive: true } as never)
  const { release, calls } = gatedTabs('veto-only', guard)
  assert.equal((await release({ tabId: 1 })).released, true)
  assert.equal(calls.length, 1)
})

test('off mode never defers, even on a red decisive checkpoint', async () => {
  const guard = freshGuard()
  applyCheckpointToReleaseGuard(guard, { claim: 'x', ok: false, decisive: true } as never)
  const { release, calls } = gatedTabs('off', guard)
  assert.equal((await release({ tabId: 1 })).released, true)
  assert.equal(calls.length, 1)
})

// --- final check without a release call (Oct 7 2026) -------------------------

import { evaluateFinalCheck } from '../../src/main/features/browser-harness/user-runtime/release-gate.ts'

function storeWithWeak(weak: Array<{ constraint: string; evidence: string }>, unmet: string[] = []) {
  return {
    declare: () => ({ total: 1, unmet }),
    cover: () => {},
    observe: () => {},
    snapshot: () => ({ total: 1, met: 1 - unmet.length, unmet, pageEvidence: { filter: [], searchOnly: [], filterAvailable: [], approximate: [], unobserved: [], weak } }),
  }
}

test('final check fires once per turn on weak page evidence and names the facet', () => {
  const guard = freshGuard()
  guard.decisivePassed = true
  const store = storeWithWeak([{ constraint: "women's blazers", evidence: 'filter-available (Women)' }])
  const first = evaluateFinalCheck({ releaseGuard: guard, constraintStore: store, mode: 'veto-only' })
  assert.ok(first)
  assert.equal(first.blocked, true)
  assert.match(first.reason, /does not back these constraints as filters/)
  assert.match(first.reason, /women's blazers/)
  assert.equal(guard.finalCheckIssued, true)
  assert.equal(evaluateFinalCheck({ releaseGuard: guard, constraintStore: store, mode: 'veto-only' }), null)
})

test('final check stays quiet when the page backs the checklist, in off mode, or without a store', () => {
  const guard = freshGuard()
  assert.equal(evaluateFinalCheck({ releaseGuard: guard, constraintStore: storeWithWeak([]), mode: 'veto-only' }), null)
  assert.equal(evaluateFinalCheck({ releaseGuard: guard, constraintStore: storeWithWeak([{ constraint: 'x', evidence: 'search-only' }]), mode: 'off' }), null)
  assert.equal(evaluateFinalCheck({ releaseGuard: guard, mode: 'veto-only' }), null)
  assert.equal(guard.finalCheckIssued, undefined)
})

test('an explicit release after the final check is not vetoed a second time for the same page state', async () => {
  const guard = freshGuard()
  guard.decisivePassed = true
  const store = storeWithWeak([{ constraint: 'x', evidence: 'search-only' }])
  assert.ok(evaluateFinalCheck({ releaseGuard: guard, constraintStore: store, mode: 'veto-only' }))
  const calls: unknown[] = []
  const tabs: Record<string, unknown> & { release?: (input?: unknown) => Promise<unknown> } = {
    release: async (input?: unknown) => { calls.push(input); return { ok: true, released: true } },
  }
  installReleaseGate({ tabs, releaseGuard: guard, constraintStore: store as never, mode: 'veto-only', observePage: async () => ({}) })
  const result = await (tabs.release as (input?: unknown) => Promise<Record<string, unknown>>)({ tabId: 1 })
  assert.equal(result.released, true)
  assert.equal(calls.length, 1)
})

test('a red decisive checkpoint still vetoes an explicit release once after a final check', async () => {
  const guard = freshGuard()
  guard.decisivePassed = true
  const store = storeWithWeak([{ constraint: 'x', evidence: 'search-only' }])
  assert.ok(evaluateFinalCheck({ releaseGuard: guard, constraintStore: store, mode: 'veto-only' }))
  applyCheckpointToReleaseGuard(guard, { claim: 'x', ok: false, decisive: true } as never)
  const { release, calls } = gatedTabs('veto-only', guard)
  const first = await release({ tabId: 1 })
  // The earlier weak-evidence notice did not report this new red checkpoint.
  assert.equal(first.released, false)
  assert.equal(calls.length, 0)
  assert.equal((await release({ tabId: 1 })).released, true)
  assert.equal(calls.length, 1)
})
