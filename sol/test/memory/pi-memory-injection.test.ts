import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  loadMemorySummaryInjected,
  persistMemorySummaryInjected,
} from '../../src/main/lib/agent-runtime/host/pi-memory-injection.ts'

async function freshSessionDir(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), 'pi-memory-injection-'))
}

test('a fresh conversation reports the memory summary as not yet injected', async () => {
  const sessionDir = await freshSessionDir()
  assert.equal(await loadMemorySummaryInjected(sessionDir), false)
})

test('persisting injected=true makes a resumed conversation skip re-injection', async () => {
  const sessionDir = await freshSessionDir()
  await persistMemorySummaryInjected(sessionDir, true)
  assert.equal(await loadMemorySummaryInjected(sessionDir), true)
})

test('persisting injected=false (post-compaction) re-arms injection for the next turn', async () => {
  const sessionDir = await freshSessionDir()
  await persistMemorySummaryInjected(sessionDir, true)
  await persistMemorySummaryInjected(sessionDir, false)
  assert.equal(await loadMemorySummaryInjected(sessionDir), false)
})

test('a corrupt marker is treated as not injected so the summary is restored', async () => {
  const sessionDir = await freshSessionDir()
  await writeFile(path.join(sessionDir, 'inspector-memory-injection.json'), '{ not valid json', 'utf8')
  assert.equal(await loadMemorySummaryInjected(sessionDir), false)
})
