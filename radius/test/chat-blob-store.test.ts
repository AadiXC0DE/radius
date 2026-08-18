import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { ChatBlobStore } from '../src/main/lib/chat/chat-blob-store.ts'

const PNG_BASE64 = Buffer.from('fake-png-bytes').toString('base64')

async function withStore(run: (store: ChatBlobStore, rootDir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-chat-blob-store-'))
  try {
    await run(new ChatBlobStore(dir), dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('round-trips a known image mime with its exact type', async () => {
  await withStore(async (store) => {
    const refId = store.store({
      turnId: 'turn-1',
      seq: 3,
      index: 0,
      base64: PNG_BASE64,
      mimeType: 'image/png',
    })
    assert.equal(refId, 'turn-1/3-0.png')
    const read = store.read(refId!)
    assert.equal(read?.mimeType, 'image/png')
    assert.equal(read?.base64, PNG_BASE64)
  })
})

test('files back modern renderable formats added for parity', async () => {
  await withStore(async (store) => {
    assert.equal(
      store.store({ turnId: 't', seq: 1, index: 0, base64: PNG_BASE64, mimeType: 'image/avif' }),
      't/1-0.avif',
    )
    assert.equal(
      store.read('t/1-0.avif')?.mimeType,
      'image/avif',
    )
  })
})

test('keeps an unknown/unrenderable mime inline instead of mislabeling it', async () => {
  await withStore(async (store, rootDir) => {
    // bug_005: HEIC etc. can't round-trip to a renderable <img>, so `store`
    // declines (returns null) and the caller keeps the image inline.
    const refId = store.store({
      turnId: 'turn-1',
      seq: 1,
      index: 0,
      base64: PNG_BASE64,
      mimeType: 'image/heic',
    })
    assert.equal(refId, null)
    // Nothing was written to disk.
    assert.equal(existsSync(join(rootDir, 'turn-1')), false)
  })
})

test('deleteTurn removes every blob filed under a turn', async () => {
  await withStore(async (store, rootDir) => {
    store.store({ turnId: 'turn-1', seq: 1, index: 0, base64: PNG_BASE64, mimeType: 'image/png' })
    store.store({ turnId: 'turn-1', seq: 2, index: 0, base64: PNG_BASE64, mimeType: 'image/png' })
    store.store({ turnId: 'turn-2', seq: 1, index: 0, base64: PNG_BASE64, mimeType: 'image/png' })
    assert.equal(existsSync(join(rootDir, 'turn-1')), true)

    store.deleteTurn('turn-1')

    // bug_004: the pruned turn's blobs are gone; a sibling turn is untouched.
    assert.equal(existsSync(join(rootDir, 'turn-1')), false)
    assert.deepEqual(readdirSync(rootDir), ['turn-2'])
  })
})

test('deleteTurn rejects unsafe path segments without touching the store', async () => {
  await withStore(async (store, rootDir) => {
    store.store({ turnId: 'turn-1', seq: 1, index: 0, base64: PNG_BASE64, mimeType: 'image/png' })
    store.deleteTurn('../turn-1')
    store.deleteTurn('..')
    assert.equal(existsSync(join(rootDir, 'turn-1')), true)
  })
})
