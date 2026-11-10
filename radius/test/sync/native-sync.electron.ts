/** Two isolated native profiles -> HTTP ciphertext relay -> native bookmarks.
 * Run only through native-sync.test.mjs, which gives this process disposable data. */
import { app, session } from 'electron'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { SyncEngine, type SyncEngineState } from '../../src/main/features/sync/sync-engine'
import { createBookmarkSyncAdapter, requireSyncBookmarkSession } from '../../src/main/features/sync/sync-bookmarks'
import { generateSyncSecret, syncKeyId } from '../../src/main/features/sync/sync-crypto'
import { transactSync, type SyncAccount } from '../../../website/src/lib/browser-sync-store'
import { parseSyncRequest, type SyncRequest, type SyncResponse } from '../../../packages/contracts/src/browser-sync'

const dataPath = process.env.RADIUS_SYNC_TEST_DATA
assert(dataPath)
mkdirSync(dataPath, { recursive: true })
app.setPath('userData', dataPath)
app.dock?.hide()
void app.whenReady().then(async () => {
  console.log(`SYNC_NATIVE_RUNTIME ${JSON.stringify({ executable: process.execPath, electron: process.versions.electron, chrome: process.versions.chrome })}`)
  if (process.env.RADIUS_SYNC_EXPECT_ELECTRON_VERSION) {
    assert.equal(process.versions.electron, process.env.RADIUS_SYNC_EXPECT_ELECTRON_VERSION, 'Unexpected Electron runtime: do not validate against a different lane')
  }
  let stored: SyncAccount | null = null
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.headers.authorization, 'Bearer isolated-test-account')
      const chunks = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const request = parseSyncRequest(JSON.parse(Buffer.concat(chunks).toString()))
      const transaction = transactSync(stored, request, Date.now())
      stored = transaction.account
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(transaction.response))
    } catch { res.writeHead(400); res.end('{}') }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  assert(address && typeof address !== 'string')
  const send = async (body: SyncRequest): Promise<SyncResponse> => {
    const response = await fetch(`http://127.0.0.1:${address.port}`, { method: 'POST', headers: { Authorization: 'Bearer isolated-test-account' }, body: JSON.stringify(body) })
    assert.equal(response.status, 200)
    return response.json()
  }
  try {
    const secret = generateSyncSecret(), account = 'workos:isolated-test-account'
    const profileId = randomUUID(), bookmarkId = randomUUID(), folderId = randomUUID()
    const a = requireSyncBookmarkSession(session.fromPartition('persist:sync-device-a'))
    const b = requireSyncBookmarkSession(session.fromPartition('persist:sync-device-b'))
    const nativePrivate = requireSyncBookmarkSession(session.fromPartition('sync-private'))
    await assert.rejects(nativePrivate.syncBookmarks(), /Private profiles/)
    await a.syncBookmarks({ expected: [], nodes: [
      { id: folderId, parent: 'bar', index: 0, title: 'Research', url: '' },
      { id: bookmarkId, parent: folderId, index: 0, title: 'Radius sync test', url: 'https://example.com/sync-test' },
    ] })
    const make = async (native: typeof a, action: 'create' | 'join') => {
      const deviceId = randomUUID(), deviceSecret = generateSyncSecret()
      await send({ version: 1, action, deviceId, deviceSecret, keyId: syncKeyId(secret) })
      const state: SyncEngineState = { version: 1, account, deviceId, cursor: 0, documents: {}, devices: [] }
      return () => new SyncEngine({ state, secret, deviceSecret, send, save: async () => {}, isCurrent: () => true,
        adapters: () => new Map([[`bookmarks:${profileId}`, createBookmarkSyncAdapter(native)]]),
      }).exchange()
    }
    const runA = await make(a, 'create'), runB = await make(b, 'join')
    await runA(); await runB()
    const canonical = async (native: typeof a) => (await native.syncBookmarks()).sort((a, b) => a.id.localeCompare(b.id))
    assert.deepEqual(await canonical(a), await canonical(b))
    assert.equal((await b.syncBookmarks()).find(node => node.id === bookmarkId)?.title, 'Radius sync test')
    assert(!JSON.stringify(stored).includes('https://example.com'))
    // Native expected-snapshot comparison rejects a stale writer without mutation.
    await assert.rejects(b.syncBookmarks({ expected: [], nodes: [] }), /conflict/)
    const before = await a.syncBookmarks()
    await a.syncBookmarks({ expected: before, nodes: before.filter(node => node.id !== bookmarkId) })
    const offline = await b.syncBookmarks()
    await b.syncBookmarks({ expected: offline, nodes: offline.map(node => node.id === bookmarkId ? { ...node, title: 'Offline edit' } : node) })
    await runA(); await runB(); await runB(); await runA()
    assert(!(await b.syncBookmarks()).some(node => node.id === bookmarkId))
    assert.deepEqual(await canonical(a), await canonical(b))
    console.log('SYNC_NATIVE_E2E_PASSED')
  } finally { await new Promise<void>(resolve => server.close(() => resolve())) }
  app.exit(0)
}).catch(error => { console.error(error); app.exit(1) })
