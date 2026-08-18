import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { extractEventImageBlobs, type ChatImageBlobSink } from '../../src/main/lib/chat/chat-event-blobs.ts'
import { ChatBlobStore } from '../../src/main/lib/chat/chat-blob-store.ts'
import { isChatImageRef, parseChatImageRefId } from '../../src/shared/chat/chat-blob-ref.ts'

const BIG = 'A'.repeat(20_000) // > MIN_IMAGE_BASE64_CHARS, valid base64 charset

function event(payload: unknown): any {
  return {
    protocol: 'radius.agent.event',
    version: 1,
    eventId: 'e1',
    conversationId: 'c1',
    turnId: 'turn-abc',
    seq: 7,
    createdAt: 0,
    kind: 'tool.completed',
    source: 'pi',
    runId: 'r1',
    payload,
  }
}

const collectingSink = () => {
  const calls: Array<{ base64: string; mimeType: string; index: number }> = []
  const sink: ChatImageBlobSink = ({ base64, mimeType, index }) => {
    calls.push({ base64, mimeType, index })
    return `turn-abc/7-${index}.png`
  }
  return { sink, calls }
}

test('extracts a data: URL image into a ref', () => {
  const { sink, calls } = collectingSink()
  const result = extractEventImageBlobs(
    event({ result: { success: { content: [{ type: 'image', data: `data:image/png;base64,${BIG}` }] } } }),
    sink,
  )
  assert.equal(result.count, 1)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].base64, BIG)
  assert.equal(calls[0].mimeType, 'image/png')
  const data = (result.event.payload as any).result.success.content[0].data
  assert.ok(isChatImageRef(data), `expected a ref, got ${String(data).slice(0, 40)}`)
})

test('extracts bare base64 with a sibling mimeType', () => {
  const { sink } = collectingSink()
  const result = extractEventImageBlobs(
    event({ result: { success: { image: { data: BIG, mimeType: 'image/jpeg' } } } }),
    sink,
  )
  assert.equal(result.count, 1)
  const data = (result.event.payload as any).result.success.image.data
  assert.ok(isChatImageRef(data))
})

test('handles Anthropic-style source.media_type', () => {
  const { sink, calls } = collectingSink()
  const result = extractEventImageBlobs(
    event({ content: [{ type: 'image', source: { type: 'base64', media_type: 'image/webp', data: BIG } }] }),
    sink,
  )
  assert.equal(result.count, 1)
  assert.equal(calls[0].mimeType, 'image/webp')
})

test('leaves small images and non-images inline', () => {
  const { sink } = collectingSink()
  const original = event({ result: { success: { content: [{ type: 'text', text: 'hello' }, { type: 'image', data: 'data:image/png;base64,AAAA' }] } } })
  const result = extractEventImageBlobs(original, sink)
  assert.equal(result.count, 0)
  assert.equal(result.event, original) // same reference when nothing extracted
})

test('does not mutate the input event', () => {
  const { sink } = collectingSink()
  const input = event({ result: { success: { image: { data: BIG, mimeType: 'image/png' } } } })
  extractEventImageBlobs(input, sink)
  assert.equal((input.payload as any).result.success.image.data, BIG)
})

test('blob store round-trips bytes and rejects unsafe ids', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'chat-blobs-'))
  try {
    const store = new ChatBlobStore(dir)
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]).toString('base64')
    const refId = store.store({ turnId: 'turn-abc', seq: 7, index: 0, base64: png, mimeType: 'image/png' })
    assert.ok(refId, 'store returned a ref id')
    const read = store.read(refId!)
    assert.ok(read)
    assert.equal(read!.mimeType, 'image/png')
    assert.equal(read!.base64, png)
    // path traversal / malformed ids are rejected
    assert.equal(store.read('../etc/passwd'), null)
    assert.equal(store.read('turn-abc/7-0'), null) // missing ext
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('ref id parses back out of the prefix', () => {
  const { sink } = collectingSink()
  const result = extractEventImageBlobs(
    event({ result: { success: { image: { data: BIG, mimeType: 'image/png' } } } }),
    sink,
  )
  const data = (result.event.payload as any).result.success.image.data
  assert.equal(parseChatImageRefId(data), 'turn-abc/7-0.png')
})
