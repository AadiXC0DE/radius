import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  BrowserShellSavedTabGroup,
  BrowserShellSavedTabGroupEnsureRequest,
} from '../../src/shared/tabs/saved-tab-groups.ts'
import { nativeMetadataForGroup, type TabGroup } from '../../src/renderer/features/tabs/groups/tab-groups.ts'
import {
  syncSavedProjectGroups,
  type SavedProjectGroupNativeLink,
  type SavedProjectGroupNativeSnapshot,
} from '../../src/renderer/features/tabs/groups/saved-project-group-sync.ts'

const project: TabGroup = {
  id: 'project-chat:alpha',
  projectId: 'alpha',
  kind: 'project-chat',
  name: 'Alpha',
  nativeGroupId: 7,
  tabIds: [2, 3],
  pinned: true,
  collapsed: false,
  createdAt: 1,
}
const saved: BrowserShellSavedTabGroup = {
  id: 'saved-alpha', title: 'Alpha', color: 'blue', pinned: true,
  shared: false, createdAt: 1, updatedAt: 1, tabs: [],
}

function snapshot(groups: TabGroup[] = [project], revision = 10): SavedProjectGroupNativeSnapshot {
  return {
    revision,
    membershipComplete: true,
    validation: { valid: true },
    groups: groups.filter((group) => group.nativeGroupId !== undefined).map((group) => ({
      groupId: group.nativeGroupId,
      metadata: nativeMetadataForGroup(group),
    })),
    states: groups.flatMap((group) => group.tabIds.map((id) => ({ id, groupId: group.nativeGroupId }))),
  }
}

function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('uninitialized deferred') }
  const promise = new Promise<T>((accept) => { resolve = accept })
  return { promise, resolve }
}

function fixture(groups = [project]) {
  const state = {
    groups,
    nativeSnapshot: snapshot(groups) as SavedProjectGroupNativeSnapshot | null,
    acceptedRevision: 10,
  }
  const requests: BrowserShellSavedTabGroupEnsureRequest[] = []
  const links: SavedProjectGroupNativeLink[] = []
  const errors: unknown[] = []
  const signatures = new Map<string, string>()
  let ensure: () => Promise<BrowserShellSavedTabGroup | null> = async () => saved
  let linkSucceeds = true
  const run = () => syncSavedProjectGroups({
    signatures,
    getCurrentState: () => state,
    ensureSavedTabGroup: (request) => { requests.push(request); return ensure() },
    foldGroups: (next) => { state.groups = next },
    linkNativeGroup: (link) => { links.push(link); return linkSucceeds },
    onError: (_phase, error) => { errors.push(error) },
  })
  return {
    state, requests, links, errors, signatures, run,
    setEnsure: (fn: typeof ensure) => { ensure = fn },
    setLinkSucceeds: (value: boolean) => { linkSucceeds = value },
  }
}

test('unchanged saved project signatures do not repeat IPC across native revisions', async () => {
  const linked = { ...project, savedGroupId: saved.id }
  const f = fixture([linked])
  await f.run()
  for (const revision of [11, 12, 13]) {
    f.state.nativeSnapshot = snapshot([linked], revision)
    f.state.acceptedRevision = revision
    await f.run()
  }
  assert.equal(f.requests.length, 1)
  assert.equal(f.links.length, 0)
  assert.deepEqual(f.requests[0], {
    id: saved.id, projectId: 'alpha', title: 'Alpha', pinned: true, position: 0, localGroupId: 7,
  })
})

test('metadata link uses the latest delivered revision after the ensure round trip', async () => {
  const f = fixture()
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const running = f.run()
  f.state.nativeSnapshot = snapshot([project], 12)
  f.state.acceptedRevision = 12
  pending.resolve(saved)
  await running
  assert.equal(f.links.length, 1)
  assert.equal(f.links[0].expectedRevision, 12)
  assert.equal(f.links[0].nativeGroupId, 7)
  assert.equal(f.links[0].anchorTabId, 2)
  assert.equal(f.links[0].group.savedGroupId, saved.id)
})

test('native group replacement while ensure is pending cannot receive the old group write', async () => {
  const f = fixture()
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const running = f.run()
  const replacement = { ...project, nativeGroupId: 12, tabIds: [4] }
  f.state.groups = [replacement]
  f.state.nativeSnapshot = snapshot([replacement], 11)
  f.state.acceptedRevision = 11
  pending.resolve(saved)
  await running
  assert.equal(f.links.length, 0)
  f.setEnsure(async () => saved)
  await f.run()
  assert.equal(f.requests[1].localGroupId, 12)
  assert.equal(f.links.length, 1)
  assert.equal(f.links[0].nativeGroupId, 12)
  assert.equal(f.links[0].anchorTabId, 4)
})

test('reused native id with another durable group identity cannot be stamped', async () => {
  const f = fixture()
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const running = f.run()
  f.state.nativeSnapshot = snapshot([{ ...project, id: 'project-chat:beta', projectId: 'beta' }], 11)
  f.state.acceptedRevision = 11
  pending.resolve(saved)
  await running
  assert.equal(f.links.length, 0)
})

test('missing native group unlinks saved local membership without writing stale metadata', async () => {
  const f = fixture()
  f.state.nativeSnapshot = snapshot([])
  await f.run()
  assert.equal(f.requests[0].localGroupId, null)
  assert.equal(f.state.groups[0].savedGroupId, saved.id)
  assert.equal(f.links.length, 0)
})

test('empty project folder remains saved without fabricating a native group', async () => {
  const empty: TabGroup = { ...project, tabIds: [] }
  delete empty.nativeGroupId
  const f = fixture([empty])
  await f.run()
  assert.equal(f.requests[0].localGroupId, null)
  assert.equal(f.requests[0].pinned, true)
  assert.equal(f.links.length, 0)
})

test('an empty preserved native group keeps its identity but cannot supply an anchor', async () => {
  const f = fixture([{ ...project, tabIds: [] }])
  await f.run()
  assert.equal(f.requests[0].localGroupId, 7)
  assert.equal(f.links.length, 0)
})

test('unknown, incomplete, invalid and superseded receipts never unlink saved membership', async () => {
  const f = fixture()
  for (const receipt of [
    null,
    { ...snapshot(), membershipComplete: false },
    { ...snapshot(), validation: { valid: false } },
    snapshot([], 9),
  ]) {
    f.state.nativeSnapshot = receipt
    await f.run()
  }
  assert.equal(f.requests.length, 0)
  assert.equal(f.signatures.size, 0)
  f.state.nativeSnapshot = snapshot()
  await f.run()
  assert.equal(f.requests[0].localGroupId, 7)
})

test('a compact ACK during ensure defers the link until its complete receipt arrives', async () => {
  const f = fixture()
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const running = f.run()
  f.state.acceptedRevision = 11
  pending.resolve(saved)
  await running
  assert.equal(f.links.length, 0)
  assert.equal(f.state.groups[0].savedGroupId, saved.id)
  assert.equal(f.signatures.size, 0)
  f.state.nativeSnapshot = snapshot([project], 11)
  f.setEnsure(async () => saved)
  await f.run()
  assert.equal(f.links.length, 1)
  assert.equal(f.links[0].expectedRevision, 11)
})

test('a moved anchor defers linking until product membership catches up', async () => {
  const f = fixture([{ ...project, savedGroupId: saved.id }])
  f.state.nativeSnapshot = snapshot([project])
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const running = f.run()
  f.state.nativeSnapshot = { ...snapshot([project], 11), states: [{ id: 2, groupId: 12 }, { id: 3, groupId: 7 }] }
  f.state.acceptedRevision = 11
  pending.resolve(saved)
  await running
  assert.equal(f.links.length, 0)
  assert.equal(f.signatures.size, 0)
  f.state.groups = [{ ...project, savedGroupId: saved.id, tabIds: [3] }]
  f.state.nativeSnapshot = { ...f.state.nativeSnapshot, revision: 12 }
  f.state.acceptedRevision = 12
  f.setEnsure(async () => saved)
  await f.run()
  assert.equal(f.links.length, 1)
  assert.equal(f.links[0].anchorTabId, 3)
})

test('a superseded ensure response does not overwrite the current saved identity', async () => {
  const f = fixture()
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const oldRun = f.run()
  f.state.groups = [{ ...project, name: 'Renamed' }]
  f.setEnsure(async () => ({ ...saved, id: 'saved-current' }))
  await f.run()
  pending.resolve(saved)
  await oldRun
  assert.equal(f.state.groups[0].savedGroupId, 'saved-current')
  assert.equal(f.links.length, 1)
  assert.equal(f.links[0].group.savedGroupId, 'saved-current')
})

test('failed ensure can retry and removed projects release their signatures', async () => {
  const f = fixture()
  const failure = new Error('ensure failed')
  f.setEnsure(async () => { throw failure })
  await f.run()
  assert.deepEqual(f.errors, [failure])
  assert.equal(f.signatures.size, 0)
  f.setEnsure(async () => saved)
  await f.run()
  assert.equal(f.requests.length, 2)
  f.state.groups = []
  await f.run()
  assert.equal(f.signatures.size, 0)
})


test('identical requests remain deduplicated while ensure is pending', async () => {
  const f = fixture([{ ...project, savedGroupId: saved.id }])
  const pending = deferred<BrowserShellSavedTabGroup | null>()
  f.setEnsure(() => pending.promise)
  const first = f.run()
  f.state.nativeSnapshot = snapshot(f.state.groups, 11)
  f.state.acceptedRevision = 11
  await f.run()
  assert.equal(f.requests.length, 1)
  pending.resolve(saved)
  await first
  await f.run()
  assert.equal(f.requests.length, 1)
})

test('a live anchor check that rejects the write retries after a later native receipt', async () => {
  const f = fixture([{ ...project, savedGroupId: saved.id }])
  f.state.nativeSnapshot = snapshot([project])
  f.setLinkSucceeds(false)
  await f.run()
  assert.equal(f.signatures.size, 0)
  f.setLinkSucceeds(true)
  f.state.nativeSnapshot = snapshot([project], 11)
  f.state.acceptedRevision = 11
  await f.run()
  assert.equal(f.links.length, 2)
  assert.equal(f.links[1].expectedRevision, 11)
})


test('a stable empty native group does not repeat ensure on every delivered revision', async () => {
  const empty = { ...project, tabIds: [] }
  const f = fixture([{ ...empty, savedGroupId: saved.id }])
  f.state.nativeSnapshot = snapshot([empty])
  await f.run()
  for (const revision of [11, 12, 13]) {
    f.state.nativeSnapshot = snapshot([empty], revision)
    f.state.acceptedRevision = revision
    await f.run()
  }
  assert.equal(f.requests.length, 1)
  assert.equal(f.links.length, 0)
})
