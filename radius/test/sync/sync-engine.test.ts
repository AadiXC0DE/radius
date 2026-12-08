import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test as nodeTest } from 'node:test'
import { createRequire } from 'node:module'
import { SyncEngine, type SyncEngineState, type SyncAdapter } from '../../src/main/features/sync/sync-engine'
import { generateSyncSecret, syncKeyId, encryptSyncMap, decryptSyncMap } from '../../src/main/features/sync/sync-crypto'
import { editSyncMap, emptySyncMap, mergeSyncMaps, readSyncMap, type SyncValues } from '../../src/main/features/sync/sync-model'
import { createBookmarkSyncAdapter, type SyncBookmark } from '../../src/main/features/sync/sync-bookmarks'
import type { SyncAccount } from '../../../website/src/lib/browser-sync-store'
import { parseSyncRequest, type SyncRequest } from '../../../packages/contracts/src/browser-sync'

const syncStoreUrl = new URL('../../../website/src/lib/browser-sync-store.ts', import.meta.url)
const hasSyncStore = existsSync(syncStoreUrl)
const { transactSync } = hasSyncStore
  ? (createRequire(import.meta.url)('../../../website/src/lib/browser-sync-store.ts') as typeof import('../../../website/src/lib/browser-sync-store'))
  : { transactSync: null as never }
const test: typeof nodeTest = ((name: string, fnOrOpts: unknown, maybeFn?: unknown) =>
  typeof fnOrOpts === 'function'
    ? nodeTest(name, { skip: !hasSyncStore && 'Requires private website/ browser-sync-store outside standalone OSS repo' }, fnOrOpts as never)
    : nodeTest(name, { skip: !hasSyncStore && 'Requires private website/ browser-sync-store outside standalone OSS repo', ...(fnOrOpts as object) }, maybeFn as never)) as typeof nodeTest

const account = 'workos:user_test'
const profile = 'profile:shared_profile_123456'
const actorA = 'aaaaaaaaaaaaaaaa'
const actorB = 'bbbbbbbbbbbbbbbb'

function setup() {
  const secret = generateSyncSecret()
  let server: SyncAccount | null = null
  let ticks = 1
  const send = async (request: SyncRequest) => {
    const result = transactSync(server, parseSyncRequest(request), ticks++)
    server = result.account
    return result.response
  }
  async function client(actor: string, initial: SyncValues) {
    const deviceSecret = generateSyncSecret()
    await send({ version: 1, action: server ? 'join' : 'create', keyId: syncKeyId(secret), deviceId: actor, deviceSecret })
    const state: SyncEngineState = { version: 1, account, deviceId: actor, cursor: 0, documents: {}, devices: [] }
    let local = structuredClone(initial)
    let saves = 0
    let current = true
    let dropReply = false
    const adapter: SyncAdapter = { capture: async () => structuredClone(local), apply: async value => { local = structuredClone(value) } }
    const options = { state, secret, deviceSecret, save: async () => { saves++ }, isCurrent: () => current,
      adapters: () => new Map([[profile, adapter]]), send: async (request: SyncRequest) => {
        const response = await send(request)
        if (dropReply) { dropReply = false; throw new Error('connection lost after commit') }
        return response
      } }
    return { state, options, deviceSecret, run: () => new SyncEngine(options).exchange(), edit: (next: SyncValues) => { local = next },
      value: () => local, saves: () => saves, dropReply: () => { dropReply = true }, invalidate: () => { current = false } }
  }
  return { client, send, secret, server: () => server }
}

test('two devices merge independent offline preference edits and converge without echo writes', async () => {
  const harness = setup()
  const a = await harness.client(actorA, { name: 'Work', color: 'blue' })
  const b = await harness.client(actorB, {})
  await a.run(); await b.run()
  assert.deepEqual(b.value(), a.value())
  a.edit({ name: 'Research', color: 'blue' }); b.edit({ name: 'Work', color: 'green' })
  await a.run(); await b.run(); await b.run(); await a.run(); await a.run(); await b.run()
  assert.deepEqual(a.value(), { name: 'Research', color: 'green' })
  assert.deepEqual(a.value(), b.value())
  const revision = harness.server()!.revision
  await a.run(); await b.run()
  assert.equal(harness.server()!.revision, revision)
  assert.ok(a.saves() > 0)
})

test('lost acknowledgement retries identical ciphertext and retains newer offline edits', async () => {
  const harness = setup()
  const a = await harness.client(actorA, { name: 'First' })
  a.dropReply()
  await assert.rejects(a.run(), /connection lost/)
  const ciphertext = a.state.documents[profile].pending!.ciphertext
  a.edit({ name: 'Second' })
  await a.run()
  assert.equal(harness.server()!.documents[profile].ciphertext, ciphertext)
  await a.run()
  const b = await harness.client(actorB, {})
  await b.run()
  assert.equal(b.value().name, 'Second')
})

test('account invalidation prevents native application after an in-flight request', async () => {
  const harness = setup()
  const a = await harness.client(actorA, { name: 'Work' })
  const send = a.options.send
  a.options.send = async request => { const response = await send(request); a.invalidate(); return response }
  await assert.rejects(a.run(), /account changed/)
  assert.equal(a.state.cursor, 0)
})

test('encryption is bound to account and document identity, and detects tampering', () => {
  const secret = generateSyncSecret()
  const map = editSyncMap(emptySyncMap(), {}, { name: 'Private Work' }, actorA)
  const encrypted = encryptSyncMap(secret, account, profile, map)
  assert.ok(!encrypted.includes('Private Work'))
  assert.deepEqual(decryptSyncMap(secret, account, profile, encrypted), map)
  assert.throws(() => decryptSyncMap(secret, 'workos:other', profile, encrypted))
  assert.throws(() => decryptSyncMap(secret, account, 'profile:other_profile_123', encrypted))
  assert.throws(() => decryptSyncMap(generateSyncSecret(), account, profile, encrypted))
  const bytes = Buffer.from(encrypted, 'base64url'); bytes[30] ^= 1
  assert.throws(() => decryptSyncMap(secret, account, profile, bytes.toString('base64url')))
})

test('concurrent same-field edits converge deterministically and deletion cannot resurrect', () => {
  const base = editSyncMap(emptySyncMap(), {}, { name: 'Base' }, actorA)
  const a = editSyncMap(base, { name: 'Base' }, { name: 'A' }, actorA)
  const b = editSyncMap(base, { name: 'Base' }, { name: 'B' }, actorB)
  assert.deepEqual(readSyncMap(mergeSyncMaps(a, b)), readSyncMap(mergeSyncMaps(b, a)))
  const id = '12345678-1234-4234-8234-123456789abc'
  const bookmark = editSyncMap(emptySyncMap(), {}, { [`${id}/title`]: 'Bookmark' }, actorA)
  const removed = editSyncMap(bookmark, { [`${id}/title`]: 'Bookmark' }, {}, actorA)
  const renamed = editSyncMap(bookmark, { [`${id}/title`]: 'Bookmark' }, { [`${id}/title`]: 'New title' }, actorB)
  assert.equal(readSyncMap(mergeSyncMaps(removed, renamed))[`${id}/deleted`], true)
})

test('revoked devices cannot read, write, or reenroll with the revoked identity', async () => {
  const harness = setup(), a = await harness.client(actorA, {}), b = await harness.client(actorB, {})
  await harness.send({ version: 1, action: 'revoke', deviceId: actorA, deviceSecret: a.deviceSecret, targetDeviceId: actorB })
  await assert.rejects(b.run(), /device_revoked/)
  await assert.rejects(harness.send({ version: 1, action: 'join', deviceId: actorB, deviceSecret: b.deviceSecret, keyId: syncKeyId(harness.secret) }), /device_revoked/)
})

test('actually removing a local-only bookmark still produces a permanent tombstone', () => {
  const id = '12345678-1234-4234-8234-123456789aaa'
  const localOnly = { [`${id}/excluded`]: true }
  const map = editSyncMap(emptySyncMap(), {}, localOnly, actorA)
  assert.equal(readSyncMap(map)[`${id}/deleted`], undefined)
  const deleted = editSyncMap(map, localOnly, {}, actorA)
  assert.equal(readSyncMap(deleted)[`${id}/deleted`], true)
  const restored = editSyncMap(map, localOnly, { [`${id}/title`]: 'Offline restore', [`${id}/excluded`]: false }, actorB)
  assert.equal(readSyncMap(mergeSyncMaps(deleted, restored))[`${id}/deleted`], true)
})

test('bookmark adapter retains unsupported local URLs and repairs concurrent folder cycles', async () => {
  const a = '12345678-1234-4234-8234-123456789aaa', b = '12345678-1234-4234-8234-123456789bbb'
  const file = '12345678-1234-4234-8234-123456789fff'
  let nodes: SyncBookmark[] = [{ id: file, parent: 'bar', index: 0, title: 'Local file', url: 'file:///private/report' }]
  const adapter = createBookmarkSyncAdapter({ syncBookmarks: async options => {
    if (options) { assert.deepEqual(options.expected, nodes); nodes = options.nodes }
    return structuredClone(nodes)
  } })
  assert.deepEqual(await adapter.capture(), { [`${file}/excluded`]: true })
  await adapter.apply({ [`${a}/title`]: 'A', [`${a}/url`]: '', [`${a}/parent`]: b, [`${a}/index`]: 0,
    [`${b}/title`]: 'B', [`${b}/url`]: '', [`${b}/parent`]: a, [`${b}/index`]: 0 })
  assert.equal(nodes.find(node => node.id === file)?.url, 'file:///private/report')
  assert.ok(nodes.some(node => node.id !== file && node.parent === 'other'))
})

test('remote deletions and edits preserve a bookmark changed to a local-only URL', async () => {
  const id = '12345678-1234-4234-8234-123456789aaa'
  let nodes: SyncBookmark[] = [{ id, parent: 'bar', index: 0, title: 'Shared', url: 'https://example.com/' }]
  const adapter = createBookmarkSyncAdapter({ syncBookmarks: async options => {
    if (options) { assert.deepEqual(options.expected, nodes); nodes = structuredClone(options.nodes) }
    return structuredClone(nodes)
  } })
  const before = await adapter.capture()
  nodes[0] = { ...nodes[0], title: 'Private file', url: 'file:///private/report' }
  const localOnly = structuredClone(nodes)
  const after = await adapter.capture()
  assert.equal(after[`${id}/excluded`], true)
  assert.equal(after[`${id}/deleted`], undefined)
  assert(!JSON.stringify(after).includes('file:///'))
  await adapter.apply({ ...before, [`${id}/deleted`]: true })
  assert.deepEqual(nodes, localOnly)
  await adapter.apply({ ...before, [`${id}/title`]: 'Remote edit' })
  assert.deepEqual(nodes, localOnly)
})

test('HTTPS to local-only to HTTPS round trip survives adapter recreation and sync', async () => {
  const harness = setup(), a = await harness.client(actorA, {}), b = await harness.client(actorB, {})
  const id = '12345678-1234-4234-8234-123456789aaa'
  const shared: SyncBookmark = { id, parent: 'bar', index: 0, title: 'Shared', url: 'https://example.com/' }
  let nodesA = [shared], nodesB: SyncBookmark[] = []
  const nativeA = { syncBookmarks: async (options?: { expected: SyncBookmark[]; nodes: SyncBookmark[] }) => {
    if (options) { assert.deepEqual(options.expected, nodesA); nodesA = structuredClone(options.nodes) }
    return structuredClone(nodesA)
  } }
  const nativeB = { syncBookmarks: async (options?: { expected: SyncBookmark[]; nodes: SyncBookmark[] }) => {
    if (options) { assert.deepEqual(options.expected, nodesB); nodesB = structuredClone(options.nodes) }
    return structuredClone(nodesB)
  } }
  a.options.adapters = () => new Map([[profile, createBookmarkSyncAdapter(nativeA)]])
  b.options.adapters = () => new Map([[profile, createBookmarkSyncAdapter(nativeB)]])
  const sync = async () => { for (let i = 0; i < 3; i++) { await a.run(); await b.run() } }
  await sync()
  assert.deepEqual(nodesB, [shared])
  nodesA = [{ ...shared, title: 'Private file', url: 'file:///private/report' }]
  await sync()
  assert.equal(nodesA[0].url, 'file:///private/report')
  assert.deepEqual(nodesB, [])
  assert(!JSON.stringify(a.state.documents[profile].map).includes('file:///'))
  Object.assign(a.state, JSON.parse(JSON.stringify(a.state)))
  nodesA = [shared]
  await sync()
  assert.deepEqual(nodesA, [shared])
  assert.deepEqual(nodesB, [shared])
  nodesA = []
  nodesB[0].title = 'Offline rename'
  await sync()
  assert.deepEqual(nodesA, [])
  assert.deepEqual(nodesB, [])
  assert.equal(readSyncMap(a.state.documents[profile].map)[`${id}/deleted`], true)
})

for (const failure of ['before-apply', 'native-return', 'capture', 'save'] as const) {
  for (const restart of [false, true]) {
    test(`exclusion recovers after ${failure} failure (${restart ? 'restart' : 'retry'}) without deleting bookmarks`, async () => {
      const harness = setup(), a = await harness.client(actorA, {}), b = await harness.client(actorB, {})
      const id = '12345678-1234-4234-8234-123456789aaa'
      const unrelatedId = '12345678-1234-4234-8234-123456789bbb'
      const privateId = '12345678-1234-4234-8234-123456789ccc'
      const shared: SyncBookmark = { id, parent: 'bar', index: 0, title: 'Shared', url: 'https://example.com/' }
      let nodesA = [shared], nodesB: SyncBookmark[] = []
      let armed = false
      let durable = structuredClone(b.state)
      const fail = () => { armed = false; throw new Error('simulated interruption') }
      const nativeA = { syncBookmarks: async (options?: { expected: SyncBookmark[]; nodes: SyncBookmark[] }) => {
        if (options) { assert.deepEqual(options.expected, nodesA); nodesA = structuredClone(options.nodes) }
        return structuredClone(nodesA)
      } }
      const nativeB = { syncBookmarks: async (options?: { expected: SyncBookmark[]; nodes: SyncBookmark[] }) => {
        if (options) {
          assert.deepEqual(options.expected, nodesB)
          if (armed && failure === 'before-apply') fail()
          nodesB = structuredClone(options.nodes)
          if (armed && failure === 'native-return') fail()
        } else if (armed && failure === 'capture' && !nodesB.some(node => node.id === id)) fail()
        return structuredClone(nodesB)
      } }
      a.options.adapters = () => new Map([[profile, createBookmarkSyncAdapter(nativeA)]])
      b.options.adapters = () => new Map([[profile, createBookmarkSyncAdapter(nativeB)]])
      b.options.save = async () => {
        if (armed && failure === 'save' && !nodesB.some(node => node.id === id)) fail()
        durable = structuredClone(b.state)
      }
      const sync = async () => { for (let i = 0; i < 3; i++) { await a.run(); await b.run() } }
      await sync()
      nodesB.push({ ...shared, id: unrelatedId, title: 'Unrelated' }, { ...shared, id: privateId, url: 'file:///private/local' })
      await sync()
      nodesA = nodesA.map(node => node.id === id ? { ...node, url: 'file:///private/report' } : node)
      await a.run()
      armed = true
      await assert.rejects(b.run(), /simulated interruption/)
      if (failure === 'before-apply') assert.ok(nodesB.some(node => node.id === id))
      else assert.ok(!nodesB.some(node => node.id === id))
      assert.equal(readSyncMap(durable.documents[profile].map)[`${id}/deleted`], undefined)
      // A real offline deletion, including a protected local-only bookmark,
      // must still be recorded while the interrupted apply is recovered.
      nodesB = nodesB.filter(node => node.id !== unrelatedId && node.id !== privateId)
      if (restart) Object.assign(b.state, structuredClone(durable))
      await b.run()
      const values = readSyncMap(b.state.documents[profile].map)
      assert.equal(values[`${id}/deleted`], undefined)
      assert.equal(values[`${id}/excluded`], true)
      assert.equal(values[`${unrelatedId}/deleted`], true)
      assert.equal(values[`${privateId}/deleted`], true)
      assert.equal(b.state.documents[profile].applyingRemovals, undefined)
      nodesA = nodesA.map(node => node.id === id ? shared : node)
      await sync()
      assert.deepEqual(nodesA, [shared])
      assert.deepEqual(nodesB, [shared])
    })
  }
}

test('disabled upload adapters retain queued changes without sending them', async () => {
  const harness = setup(), a = await harness.client(actorA, { name: 'Initial' })
  await a.run()
  a.edit({ name: 'Offline edit' })
  const adapter = a.options.adapters().get(profile)!
  a.options.adapters = () => new Map([[profile, { ...adapter, canUpload: false }]])
  const revision = harness.server()!.revision
  await a.run()
  assert.equal(harness.server()!.revision, revision)
  assert.equal(a.state.documents[profile].dirty, true)
  a.options.adapters = () => new Map([[profile, adapter]])
  await a.run()
  const b = await harness.client(actorB, {})
  await b.run()
  assert.equal(b.value().name, 'Offline edit')
})

test('pagination acknowledges writes beyond the download cursor without losing records', async () => {
  const harness = setup(), a = await harness.client(actorA, { name: 'Work' })
  await a.run()
  for (let index = 0; index < 9; index++) {
    const id = `profile:extra_profile_000${index}`
    const map = editSyncMap(emptySyncMap(), {}, { name: `Profile ${index}` }, actorA)
    await harness.send({ version: 1, action: 'exchange', deviceId: actorA, deviceSecret: a.deviceSecret,
      changes: [{ id, baseRevision: 0, ciphertext: encryptSyncMap(harness.secret, account, id, map) }] })
  }
  const b = await harness.client(actorB, {})
  let pages = 0
  while (await b.run()) { assert.ok(++pages < 10) }
  assert.equal(Object.keys(b.state.documents).length, 10)
  assert.equal(b.state.cursor, harness.server()!.revision)
})
