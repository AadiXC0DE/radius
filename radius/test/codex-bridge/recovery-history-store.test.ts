import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { CodexRecoveryHistoryStore, MAX_RECOVERY_SEED_CHARACTERS } from '../../src/main/lib/codex/recovery-history-store.ts'

test('replacing verbose tool fields retains every entry before considering an excerpt', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'recovery-fields-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const items: Record<string, unknown>[] = [
    { type: 'userMessage', id: 'request', content: [{ type: 'text', text: 'Preserve every completed action.' }] },
    ...Array.from({ length: 140 }, (_, i) => ({ type: 'commandExecution', id: `tool-${i}`,
      command: `completed-command-${i}`, status: 'completed', exitCode: i % 2,
      aggregatedOutput: `start-${i}\n${'x'.repeat(20_000)}\nend-${i}` })),
    { type: 'agentMessage', id: 'answer', text: 'Keep this whole answer: ' + 'y'.repeat(20_000) },
  ]
  const lines = items.map(item => JSON.stringify(item))
  const seed = new CodexRecoveryHistoryStore(root).buildSeed(lines, 'conversation', 'thread')
  const [header, ...recovered] = seed.split('\n').map(line => JSON.parse(line))
  assert.ok(seed.length <= MAX_RECOVERY_SEED_CHARACTERS)
  assert.equal(header.includedItems, items.length)
  assert.match(header.note, /All entries follow/)
  assert.deepEqual(recovered.map(item => item.id), items.map(item => item.id))
  assert.equal(recovered.at(-1).text, items.at(-1)!.text, 'messages are not shortened when field replacement fits')
  assert.equal(await readFile(header.path, 'utf8'), lines.join('\n'))
  for (let i = 0; i < 140; i++) {
    const item = recovered[i + 1]
    assert.equal(item.command, `completed-command-${i}`)
    assert.equal(item.status, 'completed')
    assert.equal(item.exitCode, i % 2)
    assert.equal(item.aggregatedOutput.archiveField, 'aggregatedOutput')
    assert.match(item.aggregatedOutput.preview, new RegExp(`start-${i}\\n`))
    assert.match(item.aggregatedOutput.preview, new RegExp(`end-${i}$`))
    assert.equal(item.archiveLine, i + 2)
    assert.equal(JSON.parse(lines[item.archiveLine - 1])[item.aggregatedOutput.archiveField], items[i + 1].aggregatedOutput)
  }
})

test('verbose command details and other tool payloads become field references even in a small history', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'recovery-tools-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const large = '界\\"\n'.repeat(500)
  const cases = [
    { type: 'commandExecution', command: large, commandActions: [{ type: 'unknown', command: large }],
      aggregatedOutput: large, outputArchive: { path: '/already/saved.txt', bytes: 4_000 } },
    { type: 'mcpToolCall', server: 'server', tool: 'read', arguments: { text: large }, result: { content: [{ text: large }] } },
    { type: 'dynamicToolCall', tool: 'browser_run', arguments: { code: large }, contentItems: [{ type: 'text', text: large }] },
    { type: 'functionCallOutput', output: large },
    { type: 'fileChange', changes: [{ path: 'file.ts', diff: large }] },
    { type: 'collabAgentToolCall', prompt: large },
    { type: 'subAgentActivity', result: large },
    { type: 'webSearch', action: { query: large } },
  ]
  const items: Record<string, unknown>[] = cases.map((item, i) => ({ ...item, id: `tool-${i}`, status: 'completed' }))
  const lines = items.map(item => JSON.stringify(item))
  assert.ok(lines.join('\n').length < MAX_RECOVERY_SEED_CHARACTERS)
  const [header, ...recovered] = new CodexRecoveryHistoryStore(root).buildSeed(lines, 'conversation', 'thread').split('\n').map(line => JSON.parse(line))
  const saved = (await readFile(header.path, 'utf8')).split('\n').map(line => JSON.parse(line))
  assert.deepEqual(saved, items)
  assert.equal(header.includedItems, items.length)
  for (const [i, source] of items.entries()) {
    const item = recovered[i]
    assert.equal(item.id, source.id)
    assert.equal(item.status, 'completed')
    for (const [key, value] of Object.entries(source)) {
      if ((typeof value === 'string' ? value : JSON.stringify(value)).length <= 1_024) {
        assert.deepEqual(item[key], value)
      } else {
        assert.equal(item[key].archiveField, key)
        assert.ok(item[key].preview.length < 400)
        assert.deepEqual(saved[item.archiveLine - 1][item[key].archiveField], value)
      }
    }
  }
  assert.equal(recovered[0].aggregatedOutput.archiveField, 'aggregatedOutput', 'an existing output archive never leaves the full output inline')
})

test('many small tool results still use a bounded excerpt with a complete archive', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'recovery-small-tools-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const lines = Array.from({ length: 2_000 }, (_, i) => JSON.stringify({ type: 'commandExecution', id: `tool-${i}`,
    command: 'completed', aggregatedOutput: 'small result'.repeat(40), status: 'completed', exitCode: 0 }))
  const seed = new CodexRecoveryHistoryStore(root).buildSeed(lines, 'conversation', 'thread')
  const [header, ...items] = seed.split('\n').map(line => JSON.parse(line))
  assert.ok(seed.length <= MAX_RECOVERY_SEED_CHARACTERS)
  assert.ok(items.length < lines.length)
  assert.equal(header.includedItems, items.length)
  assert.match(header.note, /selected excerpt/)
  assert.equal(await readFile(header.path, 'utf8'), lines.join('\n'))
  assert.deepEqual(items.map(item => item.archiveLine), items.map(item => item.archiveLine).sort((a, b) => a - b))
})

test('small fields stay inline and tool archiving failures retain the actual filesystem cause', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'recovery-archive-error-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const blocked = join(root, 'blocked')
  await writeFile(blocked, 'file')
  const store = new CodexRecoveryHistoryStore(blocked)
  const small = JSON.stringify({ type: 'commandExecution', aggregatedOutput: 'x'.repeat(1_024) })
  assert.equal(store.buildSeed([small], 'conversation', 'thread'), small)
  const large = JSON.stringify({ type: 'commandExecution', aggregatedOutput: 'x'.repeat(1_025) })
  assert.throws(() => store.buildSeed([large], 'conversation', 'thread'), (error: Error) => {
    assert.ok(error.cause instanceof Error)
    assert.ok(error.message.includes(error.cause.message))
    assert.match(error.message, /original conversation is unchanged/)
    return true
  })
})

test('message-heavy fallback preserves the latest request, answer, and recent completed tools', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'recovery-message-pressure-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const items = [
    { type: 'userMessage', id: 'latest-user', content: [{ type: 'text', text: 'Finish verifying the existing edits.' }] },
    ...Array.from({ length: 100 }, (_, i) => ({ type: 'agentMessage', id: `answer-${i}`, text: 'message'.repeat(600) })),
    ...Array.from({ length: 100 }, (_, i) => ({ type: 'commandExecution', id: `tool-${i}`, command: `finished-${i}`,
      aggregatedOutput: 'completed output'.repeat(10_000), status: 'completed', exitCode: 0 })),
  ]
  const lines = items.map(item => JSON.stringify(item))
  const seed = new CodexRecoveryHistoryStore(root).buildSeed(lines, 'conversation', 'thread')
  const [header, ...recovered] = seed.split('\n').map(line => JSON.parse(line))
  assert.ok(seed.length <= MAX_RECOVERY_SEED_CHARACTERS)
  for (const id of ['latest-user', 'answer-99', 'tool-99']) assert.ok(recovered.some(item => item.id === id))
  assert.equal(recovered.find(item => item.id === 'tool-99').aggregatedOutput.archiveField, 'aggregatedOutput')
  assert.equal(header.includedItems, recovered.length)
  assert.equal(await readFile(header.path, 'utf8'), lines.join('\n'))
})
