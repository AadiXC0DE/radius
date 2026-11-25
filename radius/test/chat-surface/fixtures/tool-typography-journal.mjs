// Kept self-contained so the packaged driver can evaluate this exact transaction
// inside its owned Electron process, and tests can exercise the same code.
export function insertToolTypographyJournal(db, fixture, now) {
  const { turnId, conversationId, events } = fixture
  db.exec('PRAGMA busy_timeout=5000;BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT INTO turns(id,conversation_id,request_id,status,model,active_turn_index,created_at,completed_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(turnId, conversationId, turnId, 'completed', 'synthetic-typography-fixture', 0, now, now + 43000)
    const insert = db.prepare('INSERT INTO events(turn_id,seq,event_id,kind,created_at,payload_json) VALUES(?,?,?,?,?,?)')
    for (const event of events) insert.run(event.turnId, event.seq, event.eventId, event.kind, event.createdAt, JSON.stringify(event))
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
