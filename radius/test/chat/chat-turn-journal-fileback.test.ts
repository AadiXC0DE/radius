import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import { openChatTurnJournal, type ChatTurnJournal } from '../../src/main/lib/chat/chat-turn-journal.ts'
import { isChatImageRef, parseChatImageRefId } from '../../src/shared/chat/chat-blob-ref.ts'

// Valid base64 charset, well over MIN_IMAGE_BASE64_CHARS (8_000).
const BIG_BASE64 = 'A'.repeat(20_000)

function imageEvent(seq: number, base64: string): CanonicalRadiusAgentEvent {
  return {
    protocol: 'radius.agent.event' as const,
    version: 1 as const,
    eventId: `turn-1:${seq}`,
    conversationId: 'conversation-1',
    turnId: 'turn-1',
    seq,
    createdAt: seq,
    kind: 'tool.completed',
    source: 'pi' as const,
    runId: 'run-1',
    // Browser-harness screenshot shape: { image: { data, mimeType } }.
    payload: { toolId: 't1', result: { image: { data: base64, mimeType: 'image/png' } } },
  }
}

async function withJournal(run: (journal: ChatTurnJournal) => void | Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'radius-chat-fileback-'))
  try {
    await run(openChatTurnJournal({ dbPath: join(dir, 'agent-chat.sqlite') }))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function imageField(event: CanonicalRadiusAgentEvent): unknown {
  return ((event.payload as { result?: { image?: { data?: unknown } } })?.result?.image?.data)
}

test('fileBackEventImages swaps inline base64 for a ref resolvable via readBlob', async () => {
  await withJournal((journal) => {
    const original = imageEvent(0, BIG_BASE64)
    const refd = journal.fileBackEventImages(original)

    const ref = imageField(refd)
    assert.equal(typeof ref, 'string')
    assert.ok(isChatImageRef(ref as string), 'image field should now be a chat image ref')
    assert.notEqual(ref, BIG_BASE64, 'inline base64 must not survive in the ref event')

    // The original event is not mutated (extractor returns a copy).
    assert.equal(imageField(original), BIG_BASE64)

    const refId = parseChatImageRefId(ref as string)
    assert.ok(refId, 'ref id parses out of the ref')
    const blob = journal.readBlob(refId as string)
    assert.ok(blob, 'readBlob resolves the stored bytes')
    assert.equal(blob?.mimeType, 'image/png')
    // Stored bytes decode back to the original base64 payload.
    assert.equal(Buffer.from(blob!.base64, 'base64').toString('base64'), BIG_BASE64)
  })
})

test('fileBackEventImages is idempotent — a ref event passes through unchanged', async () => {
  await withJournal((journal) => {
    const refd = journal.fileBackEventImages(imageEvent(0, BIG_BASE64))
    const ref = imageField(refd)
    assert.ok(isChatImageRef(ref as string))

    // Running it again on an already-ref'd event must not re-extract or change
    // the ref — this is what makes "extract once at the fan-out, journal insert
    // re-runs it" safe (no double work, no ref churn).
    const again = journal.fileBackEventImages(refd)
    assert.equal(imageField(again), ref)
  })
})

test('fileBackEventImages leaves small/non-image payloads untouched', async () => {
  await withJournal((journal) => {
    const plain: CanonicalRadiusAgentEvent = {
      ...imageEvent(0, BIG_BASE64),
      payload: { toolId: 't1', result: { success: { content: [{ type: 'text', text: 'hello world' }] } } },
    }
    const out = journal.fileBackEventImages(plain)
    assert.deepEqual(out.payload, plain.payload)
  })
})
