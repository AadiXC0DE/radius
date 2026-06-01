// Round-trip coverage for ReplayStore + ResponseWriter +
// readResponseRecords. We write a fake recording to disk in a temp
// dir, then read it back and check the record sequence is preserved.

import test, { describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  ReplayStore,
  openResponseWriter,
  pickManifestEntryByFingerprint,
  pickManifestEntryByOrder,
  readResponseRecords,
} from '../../src/main/lib/replay/replay-store.ts'
import type { ReplayManifest, ReplayResponseHead } from '../../src/shared/replay/contracts.ts'

describe('replay-store round-trip', () => {
  test('write/read response records preserve order and bytes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'replay-store-'))
    try {
      const store = new ReplayStore(dir)
      store.ensureScenarioDir('demo')
      const writer = await openResponseWriter(store, 'demo', 'openai', 'abc123')
      const head: ReplayResponseHead = {
        kind: 'head',
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        streaming: true,
      }
      await writer.writeHead(head)
      await writer.writeChunk(new TextEncoder().encode('data: chunk1\n\n'))
      await writer.writeChunk(new TextEncoder().encode('data: chunk2\n\n'))
      const finished = await writer.finish()
      assert.ok(finished.bytesWritten > 0)

      const records = readResponseRecords(store.responsePath('demo', 'openai', 'abc123'))
      assert.equal(records.length, 4) // head + 2 chunks + foot
      assert.equal(records[0].kind, 'head')
      assert.equal(records[1].kind, 'chunk')
      assert.equal(records[2].kind, 'chunk')
      assert.equal(records[3].kind, 'foot')

      const c1 = records[1]
      assert.equal(c1.kind, 'chunk')
      if (c1.kind !== 'chunk') return
      assert.equal(Buffer.from(c1.b64, 'base64').toString('utf-8'), 'data: chunk1\n\n')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('manifest persistence round-trip', () => {
    const dir = mkdtempSync(join(tmpdir(), 'replay-manifest-'))
    try {
      const store = new ReplayStore(dir)
      const manifest: ReplayManifest = {
        version: 1,
        scenario: 's1',
        metadata: { note: 'hello' },
        entries: [
          { index: 0, provider: 'openai', endpoint: '/v1/chat/completions', fingerprint: 'fp1', file: 'openai/fp1.jsonl', recordedAt: 1, responseBytes: 10, status: 200, streaming: true },
          { index: 1, provider: 'anthropic', endpoint: '/v1/messages', fingerprint: 'fp2', file: 'anthropic/fp2.jsonl', recordedAt: 2, responseBytes: 20, status: 200, streaming: true },
        ],
      }
      store.saveManifest(manifest)
      assert.equal(store.hasScenario('s1'), true)
      const loaded = store.loadManifest('s1')
      assert.deepEqual(loaded, manifest)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('pickManifestEntryByFingerprint matches fingerprint+provider', () => {
    const manifest: ReplayManifest = {
      version: 1,
      scenario: 's',
      metadata: {},
      entries: [
        { index: 0, provider: 'openai', endpoint: '/v1/chat/completions', fingerprint: 'a', file: 'openai/a.jsonl', recordedAt: 0, responseBytes: 0, status: 200, streaming: false },
        { index: 1, provider: 'anthropic', endpoint: '/v1/messages', fingerprint: 'a', file: 'anthropic/a.jsonl', recordedAt: 0, responseBytes: 0, status: 200, streaming: false },
      ],
    }
    assert.equal(pickManifestEntryByFingerprint(manifest, 'openai', 'a')?.index, 0)
    assert.equal(pickManifestEntryByFingerprint(manifest, 'anthropic', 'a')?.index, 1)
    assert.equal(pickManifestEntryByFingerprint(manifest, 'openai', 'missing'), null)
  })

  test('pickManifestEntryByOrder respects consumed set', () => {
    const manifest: ReplayManifest = {
      version: 1,
      scenario: 's',
      metadata: {},
      entries: [
        { index: 0, provider: 'openai', endpoint: '/v1/chat/completions', fingerprint: 'x', file: 'openai/x.jsonl', recordedAt: 0, responseBytes: 0, status: 200, streaming: false },
        { index: 1, provider: 'openai', endpoint: '/v1/chat/completions', fingerprint: 'y', file: 'openai/y.jsonl', recordedAt: 0, responseBytes: 0, status: 200, streaming: false },
      ],
    }
    const consumed = new Set<number>()
    const first = pickManifestEntryByOrder(manifest, 'openai', consumed)
    assert.equal(first?.index, 0)
    consumed.add(0)
    const second = pickManifestEntryByOrder(manifest, 'openai', consumed)
    assert.equal(second?.index, 1)
    consumed.add(1)
    assert.equal(pickManifestEntryByOrder(manifest, 'openai', consumed), null)
  })
})
