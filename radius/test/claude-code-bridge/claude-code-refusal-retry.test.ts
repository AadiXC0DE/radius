import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { forkClaudeSessionBeforePrompt } from '../../src/main/lib/claude-code/refusal-retry.ts'
import { ClaudeCodeSessionStore } from '../../src/main/lib/claude-code/session-map.ts'
import { openAgentChatDatabase } from '../../src/main/lib/chat/chat-sqlite.ts'

test('retry history and prompt UUIDs commit atomically and first-prompt retry clears only its session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-refusal-commit-'))
  const db = openAgentChatDatabase({ dbPath: join(root, 'test.sqlite') })
  try {
    const store = new ClaudeCodeSessionStore(db)
    store.setClaudeSessionId('c', 'original')
    store.setClaudeSessionId('other', 'unrelated')
    store.savePrompt({ conversationId: 'c', messageId: 'kept', messageIndex: 0, uuid: 'old-uuid', cwd: root, homePath: root, refused: false })
    db.exec(`CREATE TRIGGER fail_retry_remap BEFORE INSERT ON claude_code_prompts
      WHEN NEW.uuid = 'failed-remap' BEGIN SELECT RAISE(ABORT, 'Injected remap failure'); END`)
    assert.throws(() => store.commitRefusalRetry('c', { sessionId: 'fork', uuidMap: { 'old-uuid': 'failed-remap' } }), /Injected remap failure/)
    assert.equal(store.getClaudeSessionId('c'), 'original')
    assert.equal(store.getPrompt('c', 'kept')?.uuid, 'old-uuid')
    store.commitRefusalRetry('c', { sessionId: 'fork', uuidMap: { 'old-uuid': 'fork-uuid' } })
    const reopened = new ClaudeCodeSessionStore(db)
    assert.equal(reopened.getClaudeSessionId('c'), 'fork')
    assert.equal(reopened.getPrompt('c', 'kept')?.uuid, 'fork-uuid')
    reopened.commitRefusalRetry('c', { sessionId: null })
    assert.equal(new ClaudeCodeSessionStore(db).getClaudeSessionId('c'), null)
    assert.equal(reopened.getClaudeSessionId('other'), 'unrelated')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('refusal prompt identity survives store recreation and native fork UUID remapping', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-refusal-store-'))
  const db = openAgentChatDatabase({ dbPath: join(root, 'test.sqlite') })
  try {
    const first = new ClaudeCodeSessionStore(db)
    first.savePrompt({ conversationId: 'c', messageId: 'user-1', messageIndex: 2, uuid: 'native-original', cwd: root, homePath: root, refused: true })
    const recreated = new ClaudeCodeSessionStore(db)
    assert.equal(recreated.getPrompt('c', 'native-original')?.messageId, 'user-1')
    assert.equal(recreated.getPrompt('other-conversation', 'native-original'), null)
    recreated.remapPromptUuids('c', { 'native-original': 'native-fork' })
    assert.equal(recreated.getPrompt('c', 'user-1')?.uuid, 'native-fork')
    assert.equal(recreated.getPrompt('c', 'native-fork')?.refused, true)
    assert.equal(recreated.getPrompt('c', 'native-original'), null)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('real SDK forks before the refused prompt and retains preceding structured output and hook metadata', async () => {
  const root = await mkdtemp(join(tmpdir(), 'radius-refusal-retry-'))
  try {
    await mkdir(join(root, 'workspace'), { recursive: true })
    const cwd = await realpath(join(root, 'workspace'))
    const homePath = join(root, 'claude-home')
    const projectDir = join(homePath, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
    await mkdir(cwd, { recursive: true })
    await mkdir(projectDir, { recursive: true })
    const sessionId = randomUUID()
    const uuids = Array.from({ length: 6 }, () => randomUUID())
    const entries = [
      { type: 'user', message: { role: 'user', content: 'Kept prompt' } },
      { type: 'assistant', message: { id: 'api-kept', role: 'assistant', content: [{ type: 'text', text: 'Kept answer' }] } },
      { type: 'attachment', attachment: { type: 'structured_output', data: { kept: 'structured output' } } },
      { type: 'system', subtype: 'stop_hook_summary', hookCount: 1, preventedContinuation: false },
      { type: 'user', message: { role: 'user', content: 'Refused prompt' } },
      { type: 'assistant', message: { id: 'api-refused', role: 'assistant', content: [{ type: 'text', text: 'Withdrawn answer' }] } },
    ].map((entry, index) => ({ ...entry, uuid: uuids[index], parentUuid: uuids[index - 1] ?? null, sessionId, cwd, timestamp: new Date().toISOString(), isSidechain: false }))
    const original = entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n'
    const sourceFile = join(projectDir, `${sessionId}.jsonl`)
    await writeFile(sourceFile, original)
    const fork = await forkClaudeSessionBeforePrompt({ sessionId, promptUuid: uuids[4], cwd, homePath })
    assert.ok(fork.sessionId && fork.sessionId !== sessionId)
    assert.ok(fork.uuidMap?.[uuids[0]])
    assert.notEqual(fork.uuidMap?.[uuids[0]], uuids[0])
    const forked = await readFile(join(projectDir, `${fork.sessionId}.jsonl`), 'utf8')
    assert.match(forked, /Kept prompt/)
    assert.match(forked, /structured output/)
    assert.match(forked, /stop_hook_summary/)
    assert.doesNotMatch(forked, /Refused prompt|Withdrawn answer/)
    assert.equal(await readFile(sourceFile, 'utf8'), original)
    await assert.rejects(forkClaudeSessionBeforePrompt({ sessionId, promptUuid: randomUUID(), cwd, homePath }))
    const firstPrompt = await forkClaudeSessionBeforePrompt({ sessionId, promptUuid: uuids[0], cwd, homePath })
    assert.equal(firstPrompt.sessionId, null)
    assert.equal(await readFile(sourceFile, 'utf8'), original)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
