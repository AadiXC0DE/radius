import assert from 'node:assert/strict'
import test from 'node:test'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import { SpaceSessionRouter, type SpaceSessionDecision, type SpaceSessionReference, type SpaceSessionRoutingState } from '../../src/main/features/profiles/window-manager/space-session-router'
import type { BrowserShellProfileTabSessionSnapshot, BrowserShellProfileWindowSession } from '../../src/shared/tabs/tab-session'

function saved(id: string, tabs: number, updatedAt = 1): BrowserShellProfileWindowSession {
  return { id, updatedAt, tabs: Array.from({ length: tabs }, (_, i) => ({ id: `${id}-${i}`, url: `https://example.test/${i}` })),
    activeTabId: `${id}-0`, groups: [] }
}

function fixture() {
  const registry = new SpaceRegistry({ profiles: () => ['default', 'work'].map(id => ({ id, name: id,
    avatar: '', partition: `persist:${id}`, createdAtMs: 1 })), load: () => null, save() {} })
  const research = registry.create({ profileId: 'work', name: 'Research', color: 'purple' })
  const profiles = new Map<string, BrowserShellProfileTabSessionSnapshot>()
  const decisions: SpaceSessionDecision[] = []
  let state: SpaceSessionRoutingState | null = null
  const host = { load: () => state, save: (value: SpaceSessionRoutingState) => { state = structuredClone(value) },
    spaces: () => registry.list(), spaceForSession: (profile: string, id: string) => registry.spaceForSession(profile, id),
    readProfile: (id: string) => profiles.get(id) ?? null, newSessionId: (id: string) => registry.newWindowSessionId(id),
    report: (value: SpaceSessionDecision) => decisions.push(value) }
  const ref = (spaceId: string, sessionId = registry.newWindowSessionId(spaceId)): SpaceSessionReference => ({
    spaceId, profileId: registry.get(spaceId)!.profileId, sessionId,
  })
  return { registry, research, profiles, decisions, host, ref, router: new SpaceSessionRouter(host), state: () => state }
}

test('five eager collections give the foreground surface the 99-tab last-active legacy session', () => {
  const f = fixture()
  const roots = Array.from({ length: 5 }, () => f.ref('work'))
  const large = saved('window-last-active', 99, 10)
  large.groups = Array.from({ length: 15 }, (_, i) => ({ id: `group-${i}`, name: `Group ${i}`, color: 'blue', collapsed: false,
    createdAt: 1, tabIds: large.tabs.slice(i * 6, i * 6 + 6).map(tab => tab.id) }))
  large.layout = { slots: [{ id: 'split', root: { kind: 'split', id: 'root', axis: 'horizontal', children: [
    { kind: 'leaf', id: 'left', tabId: large.tabs[0].id }, { kind: 'leaf', id: 'right', tabId: large.tabs[1].id },
  ] } }], activeSlotId: 'split', focusedCellId: 'right' }
  f.profiles.set('default', { version: 3, lastActiveWindowId: large.id,
    windows: [large, ...[1, 1, 1, 2, 1].map((count, i) => saved(`window-placeholder-${i}`, count, 100 + i))] })
  f.profiles.set('work', { version: 3, lastActiveWindowId: roots[4].sessionId, windows: roots.map(root => saved(root.sessionId, 3)) })
  f.router.reserveRestore(roots)
  // Creation still runs in normal oldest/last-active-last order.
  const selected = roots.map(root => f.router.select(root, f.registry.get('default')!))
  assert.equal(selected[4].saved, large)
  assert.equal(selected[4].saved?.groups.length, 15)
  assert.equal(selected[4].saved?.layout, large.layout)
  assert.equal(new Set(selected.map(value => value.reference.sessionId)).size, 5)
  assert.equal(f.profiles.get('default')!.windows.length, 6, 'Legacy records are never deleted to hide ambiguity')
  assert(f.decisions.some(d => d.reason === 'last-active' && d.saved === large))
  assert(f.decisions.some(d => d.reason === 'unassigned'))
})

test('six legacy sessions remain reachable from five startup roots and an additional durable surface', () => {
  const f = fixture(), selectedSpace = f.registry.get('work')!, inactiveSpace = f.registry.get('default')!
  const roots = Array.from({ length: 5 }, () => f.ref('work'))
  const windows = Array.from({ length: 6 }, (_, i) => saved(`legacy-${i}`, i + 1, i))
  f.profiles.set('work', { version: 3, windows: roots.map(root => saved(root.sessionId, 1)), lastActiveWindowId: roots[4].sessionId })
  f.profiles.set('default', { version: 3, windows, lastActiveWindowId: windows[0].id })
  const originalData = JSON.stringify([...f.profiles])
  const additional = f.router.additionalStartupRoots(selectedSpace, roots)
  assert.equal(additional.length, 1, 'The sixth inactive session must have a reachable startup surface')
  assert(!f.decisions.some(decision => decision.reason === 'unassigned'), 'Recovered leftovers are not unresolved anomalies')
  f.router.reserveRestore([...additional, ...roots])
  const restored = [...additional, ...roots].map(root => f.router.select(root, inactiveSpace).reference.sessionId)
  assert.deepEqual(new Set(restored), new Set(windows.map(window => window.id)))
  assert.equal(restored.at(-1), windows[0].id, 'Foreground keeps last-active priority')
  assert.equal(JSON.stringify([...f.profiles]), originalData, 'Routing cannot rewrite tab snapshots')
  const restarted = new SpaceSessionRouter(f.host)
  const nextAdditional = restarted.additionalStartupRoots(selectedSpace, roots)
  assert.deepEqual(nextAdditional, additional, 'Unsaved selected-Space placeholder has a stable durable owner')
  restarted.reserveRestore([...nextAdditional, ...roots])
  assert.deepEqual([...nextAdditional, ...roots].map(root => restarted.select(root, inactiveSpace).reference.sessionId), restored)
})

test('legacy recovery aligns leftovers across Spaces without stealing existing associations', () => {
  const f = fixture(), root = f.ref('work'), protectedRoot = f.ref('default')
  const own = f.ref(f.research.id)
  f.router.remember(protectedRoot, { durable: true })
  f.router.remember(own, { source: protectedRoot, durable: true })
  const researchIds = [own.sessionId, ...Array.from({ length: 3 }, () => f.ref(f.research.id).sessionId)]
  f.profiles.set('work', { version: 3, lastActiveWindowId: root.sessionId,
    windows: [saved(root.sessionId, 1), ...researchIds.map(id => saved(id, 2))] })
  f.profiles.set('default', { version: 3, lastActiveWindowId: protectedRoot.sessionId,
    windows: [saved(protectedRoot.sessionId, 1), saved('legacy-default-1', 3), saved('legacy-default-2', 4)] })
  const additional = f.router.additionalStartupRoots(f.registry.get('work')!, [root])
  const allRoots = [...additional, root]
  f.router.reserveRestore(allRoots)
  assert.equal(allRoots.length, 4, 'Use the maximum per-Space session count, not one window per leftover')
  assert.deepEqual(new Set(allRoots.map(source => f.router.select(source, f.research).reference.sessionId)), new Set(researchIds))
  assert.equal(f.router.select(protectedRoot, f.research).reference.sessionId, own.sessionId)
  const associations = f.state()!.surfaces.flat().map(ref => `${ref.profileId}:${ref.sessionId}`)
  assert.equal(new Set(associations).size, associations.length)
})

test('no selected-Space snapshot still recovers every inactive legacy session', () => {
  const f = fixture()
  f.profiles.set('default', { version: 3, windows: [saved('legacy-1', 2), saved('legacy-2', 3)], lastActiveWindowId: 'legacy-2' })
  const additional = f.router.additionalStartupRoots(f.research, [])
  assert.equal(additional.length, 2)
  f.router.reserveRestore(additional)
  assert.deepEqual(new Set(additional.map(root => f.router.select(root, f.registry.get('default')!).reference.sessionId)), new Set(['legacy-1', 'legacy-2']))
})

test('newest fallback stays within its Space even when several Spaces share a Profile', () => {
  const f = fixture(), root = f.ref('default')
  const own = saved(f.registry.newWindowSessionId(f.research.id), 4, 5)
  const other = saved(f.registry.newWindowSessionId('work'), 99, 999)
  f.profiles.set('work', { version: 3, lastActiveWindowId: other.id,
    windows: [saved(f.registry.newWindowSessionId(f.research.id), 1, 1), other, own] })
  f.router.reserveRestore([root])
  assert.equal(f.router.select(root, f.research).saved, own)
  assert(f.decisions.some(d => d.reason === 'newest' && d.saved === own))
})

test('update roots across Profiles are reserved before eager creation can take them', () => {
  const f = fixture(), work = f.ref('work'), personal = f.ref('default')
  const counterpart = saved('legacy-counterpart', 3)
  f.profiles.set('default', { version: 3, lastActiveWindowId: personal.sessionId,
    windows: [counterpart, saved(personal.sessionId, 99)] })
  f.router.reserveRestore([personal, work])
  assert.equal(f.router.select(work, f.registry.get('default')!).saved, counterpart)
  assert.equal(f.router.select(personal, f.registry.get('default')!).reference.sessionId, personal.sessionId)
})

test('durable associations survive restart and override later last-active/recency changes', () => {
  const f = fixture(), roots = [f.ref('work'), f.ref('work')]
  const windows = [saved('legacy-first', 7, 1), saved('legacy-second', 11, 2)]
  f.profiles.set('default', { version: 3, lastActiveWindowId: windows[1].id, windows })
  f.router.reserveRestore(roots)
  const first = roots.map(root => f.router.select(root, f.registry.get('default')!).reference.sessionId)
  f.profiles.get('default')!.lastActiveWindowId = windows[0].id
  windows[0].updatedAt = 1000
  const restarted = new SpaceSessionRouter(f.host)
  restarted.reserveRestore([...roots].reverse())
  assert.deepEqual(roots.map(root => restarted.select(root, f.registry.get('default')!).reference.sessionId), first)
})

test('a new user window cannot claim an old window session while preparing Spaces', () => {
  const f = fixture(), root = f.ref('work')
  f.profiles.set('default', { version: 3, lastActiveWindowId: 'legacy', windows: [saved('legacy', 99)] })
  f.router.remember(root, { durable: true })
  const choice = f.router.select(root, f.registry.get('default')!)
  assert.equal(choice.saved, null)
  assert.notEqual(choice.reference.sessionId, 'legacy')
})

test('a newly imported Space claims its seed in the running browser exactly once', () => {
  const f = fixture(), root = f.ref('default'), other = f.ref('default')
  f.router.remember(root, { durable: true })
  f.router.remember(other, { durable: true })
  const imported = saved(`space:${encodeURIComponent(f.research.id)}:import`, 19)
  f.profiles.set('work', { version: 3, lastActiveWindowId: imported.id, windows: [imported] })
  const selected = f.router.select(root, f.research)
  assert.equal(selected.saved, imported, 'First live Space preparation restores the imported tabs')
  assert.equal(f.router.select(other, f.research).saved, null, 'Another browser window must not steal or clone the imported session')
  const restarted = new SpaceSessionRouter(f.host)
  assert.equal(restarted.select(root, f.research).saved?.id, imported.id)
  assert.equal(restarted.select(other, f.research).saved, null)
})

test('a surface with an unsaved prepared Space still restarts as an independent surface', () => {
  const f = fixture(), roots = [f.ref('work'), f.ref('work')]
  f.profiles.set('work', { version: 3, lastActiveWindowId: roots[1].sessionId, windows: roots.map(root => saved(root.sessionId, 3)) })
  for (const root of roots) f.router.remember(root, { durable: true })
  const prepared = roots.map(root => f.router.select(root, f.research).reference)
  assert(!f.profiles.get('work')!.windows.some(window => prepared.some(ref => ref.sessionId === window.id)))
  const restarted = new SpaceSessionRouter(f.host)
  assert.deepEqual(restarted.additionalStartupRoots(f.research, []), prepared)
  assert.equal(restarted.additionalStartupRoots(f.research, prepared).length, 0)
  assert.equal(f.profiles.get('work')!.windows.length, 2)
})

for (const seed of ['imported-startup-window', 'space:work:imported-startup-window']) {
  test(`NUX claims legacy importer seed ${seed} before creating a native window`, () => {
    const f = fixture(), root = f.ref('default'), other = f.ref('default')
    f.router.remember(root); f.router.remember(other)
    const imported = saved(seed, 16)
    f.profiles.set('work', { version: 3, windows: [imported], lastActiveWindowId: seed })
    const decision = f.router.select(root, f.registry.get('work')!)
    assert.equal(decision.saved, imported)
    assert.equal(decision.reference.sessionId, seed)
    assert.equal(f.router.select(other, f.registry.get('work')!).saved, null)
    const restarted = new SpaceSessionRouter(f.host)
    assert.equal(restarted.select(root, f.registry.get('work')!).saved?.tabs.length, 16)
  })
}

test('a missing associated snapshot is reported and never replaced with another surface', () => {
  const f = fixture(), root = f.ref('work'), own = f.ref('default')
  f.router.remember(root, { durable: true })
  f.router.remember(own, { source: root, durable: true })
  f.profiles.set('default', { version: 3, lastActiveWindowId: 'other', windows: [saved('other', 99)] })
  const result = f.router.select(root, f.registry.get('default')!)
  assert.equal(result.reference.sessionId, own.sessionId)
  assert.equal(result.saved, null)
  assert.equal(f.decisions.at(-1)?.reason, 'missing-associated')
})

test('closed sessions relinquish associations; corrupt/duplicate associations are rejected', () => {
  const f = fixture(), root = f.ref('work')
  f.router.remember(root, { durable: true })
  assert.throws(() => new SpaceSessionRouter({ ...f.host, load: () => ({ version: 1, surfaces: [f.state()!.surfaces[0], f.state()!.surfaces[0]] }) }), /Invalid/)
  f.router.forget(root)
  assert.deepEqual(f.state()!.surfaces, [])
})

test('changing a Space Profile preserves each surface association across restart', () => {
  const f = fixture()
  const root = f.ref('default')
  f.router.remember(root)
  const previous = f.router.select(root, f.research).reference
  const snapshot = saved(previous.sessionId, 3)
  f.profiles.set('default', { version: 3, windows: [snapshot], lastActiveWindowId: snapshot.id })
  f.registry.setProfile(f.research.id, 'default')
  f.router.reassignProfile(f.research.id, 'default', new Map([[previous.sessionId, snapshot.id]]))
  const selected = f.router.select(root, f.registry.get(f.research.id)!)
  assert.equal(selected.reference.profileId, 'default')
  assert.equal(selected.saved?.tabs.length, 3)
  const restarted = new SpaceSessionRouter(f.host)
  assert.equal(restarted.select(root, f.registry.get(f.research.id)!).saved?.id, snapshot.id)
})

test('a failed catalog switch can roll back routing before any async work', () => {
  const f = fixture(), root = f.ref('default')
  f.router.remember(root)
  const previous = f.router.select(root, f.research).reference
  const before = structuredClone(f.state())
  const rollback = f.router.reassignProfile(f.research.id, 'default', new Map())
  rollback()
  assert.deepEqual(f.state(), before)
  assert.equal(f.router.select(root, f.research).reference.profileId, previous.profileId)
})
