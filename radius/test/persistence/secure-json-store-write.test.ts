import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { SecureJsonStore, type SecureJsonStoreRuntime } from '../../src/main/lib/storage/secure-json-store.ts'

test('secure store atomically replaces ciphertext with owner-only permissions', async (t) => {
  const { store, filePath, runtime, dir } = await fixture()
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await store.save({ session: 'new' })
  assert.deepEqual(await store.load(), { session: 'new' })
  assert.deepEqual(await new SecureJsonStore(options, runtime).load(), { session: 'new' })
  assert.equal((await fs.stat(filePath)).mode & 0o777, 0o600)
  assert.deepEqual(await fs.readdir(dir), ['auth.json'])
})

for (const failure of ['partial-write', 'sync', 'close', 'rename'] as const) {
  test(`secure store ${failure} failure preserves previous ciphertext and cache`, async (t) => {
    const { store, filePath, runtime, dir } = await fixture()
    t.after(() => fs.rm(dir, { recursive: true, force: true }))
    const original = await fs.readFile(filePath)
    const diskError = Object.assign(new Error('injected disk failure'), { code: failure === 'partial-write' ? 'ENOSPC' : 'EIO' })
    if (failure === 'rename') {
      t.mock.method(fs, 'rename', async () => { throw diskError })
    } else {
      const open = fs.open.bind(fs)
      t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
        const handle = await open(...args)
        if (failure === 'partial-write') {
          t.mock.method(handle, 'writeFile', async () => {
            await handle.write(Buffer.from('truncated ciphertext'))
            throw diskError
          })
        } else if (failure === 'sync') {
          t.mock.method(handle, 'sync', async () => { throw diskError })
        } else {
          const close = handle.close.bind(handle)
          t.mock.method(handle, 'close', async () => { await close(); throw diskError }, { times: 1 })
        }
        return handle
      })
    }
    await assert.rejects(store.save({ session: 'new' }), (error) => error === diskError)
    assert.deepEqual(await fs.readFile(filePath), original)
    assert.deepEqual(await store.load(), { session: 'old' })
    assert.deepEqual(await new SecureJsonStore(options, runtime).load(), { session: 'old' })
    assert.deepEqual(await fs.readdir(dir), ['auth.json'], 'remove incomplete temporary ciphertext')
    t.mock.restoreAll()
    await store.save({ session: 'retry' })
    assert.deepEqual(await new SecureJsonStore(options, runtime).load(), { session: 'retry' })
  })
}

test('secure store clear() issued during a pending save() leaves the file deleted', async (t) => {
  const { store, filePath, runtime, dir } = await fixture()
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  // Pause the save just before its rename: the temporary ciphertext is fully
  // written, but the destination has not been replaced yet.
  const rename = fs.rename.bind(fs)
  let releaseRename!: () => void
  const renameReleased = new Promise<void>((resolve) => { releaseRename = resolve })
  let renameReached!: () => void
  const renameStarted = new Promise<void>((resolve) => { renameReached = resolve })
  t.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
    renameReached()
    await renameReleased
    return rename(...args)
  }, { times: 1 })
  const pendingSave = store.save({ session: 'new' })
  await renameStarted
  // Sign-out races the in-flight refresh write. clear() was issued AFTER
  // save(), so the store must end up cleared, not re-created by the rename.
  const pendingClear = store.clear()
  releaseRename()
  await Promise.all([pendingSave, pendingClear])
  await assert.rejects(fs.stat(filePath), (error) => (error as NodeJS.ErrnoException).code === 'ENOENT')
  assert.equal(await store.load(), null)
  assert.equal(await new SecureJsonStore(options, runtime).load(), null)
  assert.deepEqual(await fs.readdir(dir), [])
})

type Session = { session: string }
const options = { fileName: 'auth.json', validate: (value: unknown): value is Session =>
  Boolean(value && typeof value === 'object' && typeof (value as Session).session === 'string') }

async function fixture() {
  const dir = await fs.mkdtemp(join(tmpdir(), 'radius-store-write-'))
  const runtime: SecureJsonStoreRuntime = {
    app: { getPath: () => dir, isPackaged: true, isReady: () => true, whenReady: async () => {} },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text) => Buffer.from(`cipher:${text}`),
      decryptString: (bytes) => bytes.toString().slice('cipher:'.length),
    },
  }
  const store = new SecureJsonStore(options, runtime)
  await store.save({ session: 'old' })
  return { store, runtime, dir, filePath: join(dir, options.fileName) }
}
