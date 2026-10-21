import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import * as visualizationModule from '../../../packages/chat-core/src/visualization.ts'
const { splitVisualizationMarkdown, normalizeVisualizationWidgetState, visualizationExternalUrl, VISUALIZATION_START, VISUALIZATION_END } = (Reflect.get(visualizationModule, 'default') ?? visualizationModule) as typeof visualizationModule
import { ChatVisualizationStore, readVisualizationFragment } from '../../src/main/lib/chat/chat-visualization-store.ts'
import { openAgentChatDatabase } from '../../src/main/lib/chat/chat-sqlite.ts'
import { SqliteChatTurnJournal } from '../../src/main/lib/chat/chat-turn-journal.ts'

const marker = (path: string) => `${VISUALIZATION_START}${JSON.stringify({ path, mode: 'wide' })}${VISUALIZATION_END}`

test('recognizes standalone markers, preserves Markdown and stable keys during streaming', () => {
  const first = splitVisualizationMarkdown(`Before\n\n${marker('/tmp/chart.html')}\n`, true)
  const next = splitVisualizationMarkdown(`Before\n\n${marker('/tmp/chart.html')}\nAfter`, true)
  assert.equal(first[1].kind, 'visualization')
  assert.equal(first[1].key, next[1].key)
  assert.equal(next[2].kind, 'markdown')
  assert.equal(splitVisualizationMarkdown('Before\n' + VISUALIZATION_START + '{"pa', true)[1].kind, 'pending')
  assert.equal(splitVisualizationMarkdown(VISUALIZATION_START + '{"pa', false)[0].kind, 'markdown')
})

test('never executes quoted, inline, fenced, indented, or malformed markers', () => {
  for (const text of [`\`${marker('/tmp/a.html')}\``, `Example ${marker('/tmp/a.html')}`, `> ${marker('/tmp/a.html')}`,
    `    ${marker('/tmp/a.html')}`, `\t${marker('/tmp/a.html')}`, `\`\`\`text\n${marker('/tmp/a.html')}\n\`\`\``,
    `~~~~\n${marker('/tmp/a.html')}\n~~~~`, `${VISUALIZATION_START}{bad}${VISUALIZATION_END}`, marker('/etc/passwd')]) {
    assert.ok(splitVisualizationMarkdown(text).every(part => part.kind === 'markdown'), text)
  }
})

test('rejects invalid state and external URL schemes; private and model fields stay distinct', () => {
  assert.deepEqual(normalizeVisualizationWidgetState({ modelContent: { choice: 3 } }), { modelContent: { choice: 3 }, privateContent: null })
  for (const state of [null, [], { modelContent: NaN }, { modelContent: 'x'.repeat(17000) }, { imageIds: ['x'] }]) {
    assert.throws(() => normalizeVisualizationWidgetState(state))
  }
  for (const href of ['javascript:alert(1)', 'file:///etc/passwd', 'radius://settings', 'data:text/html,hi', 'https://a:b@example.com']) assert.equal(visualizationExternalUrl(href), null)
  assert.equal(visualizationExternalUrl('https://example.com'), 'https://example.com/')
})

test('artifact snapshots survive source changes/deletion and store reconstruction, scoped by conversation and source', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-viz-'))
  const db = openAgentChatDatabase({ dbPath: join(dir, 'chat.sqlite') })
  try {
    const file = join(dir, 'chart.html')
    writeFileSync(file, '<button>First</button>')
    const store = new ChatVisualizationStore(db)
    const identity = { conversationId: 'chat', sourceId: 'run-1', path: file }
    assert.throws(() => store.load(identity), /not available/)
    const first = store.capture(identity)
    store.saveState({ conversationId: 'chat', artifactId: first.artifactId, widgetState: { modelContent: { choice: 2 }, privateContent: { tab: 'a' } }, designState: { values: { x: 5 } } })
    writeFileSync(file, '<button>Second</button>')
    assert.equal(store.capture(identity).html, '<button>First</button>')
    assert.equal(store.capture({ ...identity, sourceId: 'run-2' }).html, '<button>Second</button>')
    rmSync(file)
    const restored = new ChatVisualizationStore(db).load(identity)
    assert.equal(restored.html, '<button>First</button>')
    assert.deepEqual(restored.widgetState, { modelContent: { choice: 2 }, privateContent: { tab: 'a' } })
    assert.deepEqual(restored.designState, { values: { x: 5 } })
    assert.throws(() => store.saveState({ conversationId: 'other', artifactId: first.artifactId, designState: {} }), /does not belong/)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('completed canonical messages capture artifacts before any renderer loads them and pruning deletes them', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-viz-journal-'))
  const db = openAgentChatDatabase({ dbPath: join(dir, 'chat.sqlite') })
  try {
    const file = join(dir, 'chart.html')
    writeFileSync(file, '<div>Saved by the journal</div>')
    const journal = new SqliteChatTurnJournal(db, join(dir, 'blobs'))
    journal.createTurn({ id: 'turn', conversationId: 'chat', requestId: 'request', model: 'test', createdAt: 1, status: 'running', activeTurnIndex: 0 })
    journal.appendEvents([{ protocolVersion: 1, eventId: 'message', turnId: 'turn', runId: 'run', conversationId: 'chat', seq: 1,
      kind: 'message.completed', createdAt: 2, source: 'test', status: 'completed', payload: { text: marker(file) } } as never])
    rmSync(file)
    const store = new ChatVisualizationStore(db)
    assert.equal(store.load({ conversationId: 'chat', sourceId: 'run', path: file }).html, '<div>Saved by the journal</div>')
    journal.flushAll()
    db.prepare('DELETE FROM turns WHERE id = ?').run('turn')
    assert.equal((db.prepare('SELECT count(*) AS n FROM chat_visualizations').get() as { n: number }).n, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('file reader rejects symlinks, documents, invalid UTF-8, and oversized files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-viz-files-'))
  try {
    const file = join(dir, 'chart.html')
    for (const content of ['<!doctype html><p>full document</p>', '<body>body</body>', 'x'.repeat(1_000_001), Buffer.from([0xff])]) {
      writeFileSync(file, content)
      assert.throws(() => readVisualizationFragment(file))
    }
    writeFileSync(file, '<p>Valid</p>')
    symlinkSync(file, join(dir, 'link.html'))
    assert.throws(() => readVisualizationFragment(join(dir, 'link.html')))
    assert.equal(readVisualizationFragment(file), '<p>Valid</p>')
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
