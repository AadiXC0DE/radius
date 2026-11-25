import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { toolTypographyFixture } from './fixtures/tool-typography.mjs'
import { insertToolTypographyJournal } from './fixtures/tool-typography-journal.mjs'

test('two replay runs in the same profile retain the first run and unrelated journal rows', () => {
  const directory = mkdtempSync(join(tmpdir(), 'tool-typography-journal-'))
  const path = join(directory, 'agent-chat.sqlite')
  let db = new DatabaseSync(path)
  try {
    db.exec(`
      CREATE TABLE turns(id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL,
        request_id TEXT UNIQUE NOT NULL, status TEXT NOT NULL, model TEXT,
        active_turn_index INTEGER, created_at INTEGER NOT NULL, completed_at INTEGER);
      CREATE TABLE events(turn_id TEXT NOT NULL REFERENCES turns(id), seq INTEGER NOT NULL,
        event_id TEXT UNIQUE NOT NULL, kind TEXT NOT NULL, created_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL, PRIMARY KEY(turn_id,seq));
      INSERT INTO turns VALUES('unrelated-turn','unrelated-conversation','unrelated-request','completed','keep-model',0,1,2);
      INSERT INTO events VALUES('unrelated-turn',1,'unrelated-event','message.completed',2,'{"text":"keep unchanged"}');
    `)
    const unrelatedTurn = db.prepare('SELECT * FROM turns WHERE id=?').get('unrelated-turn')
    const unrelatedEvent = db.prepare('SELECT * FROM events WHERE event_id=?').get('unrelated-event')
    // Deliberately identical timestamps: uniqueness must not depend on the clock.
    const first = toolTypographyFixture({ now: 1795500000000 })
    const second = toolTypographyFixture({ now: 1795500000000 })
    // Serialize/evaluate exactly as the packaged inspector driver does.
    const insert = fixture => runInNewContext(`(${insertToolTypographyJournal.toString()})(db, ${JSON.stringify(fixture)}, 1795500000000)`, { db })
    insert(first)
    const firstTurn = db.prepare('SELECT * FROM turns WHERE id=?').get(first.turnId)
    const firstEvents = db.prepare('SELECT * FROM events WHERE turn_id=? ORDER BY seq').all(first.turnId)
    db.close()
    db = new DatabaseSync(path)
    insert(second)
    assert.notEqual(first.conversationId, second.conversationId)
    assert.notEqual(first.turnId, second.turnId)
    assert.notEqual(first.runId, second.runId)
    assert.equal(new Set([...first.events, ...second.events].map(event => event.eventId)).size, first.events.length + second.events.length)
    assert.deepEqual(db.prepare('SELECT * FROM turns WHERE id=?').get(first.turnId), firstTurn)
    assert.deepEqual(db.prepare('SELECT * FROM events WHERE turn_id=? ORDER BY seq').all(first.turnId), firstEvents)
    assert.equal(db.prepare('SELECT count(*) AS count FROM turns').get().count, 3)
    assert.equal(db.prepare('SELECT count(*) AS count FROM events WHERE turn_id=?').get(second.turnId).count, second.events.length)
    assert.deepEqual(db.prepare('SELECT * FROM turns WHERE id=?').get('unrelated-turn'), unrelatedTurn)
    assert.deepEqual(db.prepare('SELECT * FROM events WHERE event_id=?').get('unrelated-event'), unrelatedEvent)
    // An event collision must roll back the new turn, never delete old rows.
    const invalid = toolTypographyFixture({ now: 1795500000000 })
    invalid.events[1].eventId = 'unrelated-event'
    assert.throws(() => insert(invalid), /UNIQUE constraint failed/)
    assert.equal(db.prepare('SELECT count(*) AS count FROM turns').get().count, 3)
    assert.equal(db.prepare('SELECT count(*) AS count FROM events WHERE turn_id=?').get(invalid.turnId).count, 0)
    assert.deepEqual(db.prepare('SELECT * FROM events WHERE event_id=?').get('unrelated-event'), unrelatedEvent)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
