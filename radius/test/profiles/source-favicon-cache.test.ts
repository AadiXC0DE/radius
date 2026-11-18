import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadFaviconMaps, faviconForUrl } from '../../src/main/features/profiles/import/lib/source-favicon-maps'

for (const mode of ['exclusive', 'rollback', 'wal'] as const) {
  test(`imports cached favicons from a live ${mode} database without changing the source`, async () => {
    const directory = mkdtempSync(join(tmpdir(), 'favicon-cache-test-'))
    const db = join(directory, 'Favicons')
    execFileSync('sqlite3', [db, `
      CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER);
      CREATE TABLE favicons(id INTEGER);
      CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER);
      INSERT INTO icon_mapping VALUES ('https://example.invalid/page',1);
      INSERT INTO favicons VALUES (1);
      INSERT INTO favicon_bitmaps VALUES (1,x'89504e470d0a1a0a',32);
    `])
    const child = spawn('sqlite3', [db], { stdio: ['pipe', 'pipe', 'pipe'] })
    const closed = once(child, 'close')
    try {
      const ready = new Promise<void>((resolve, reject) => {
        let output = ''
        child.stdout.on('data', chunk => { output += chunk.toString(); if (output.includes('READY')) resolve() })
        child.once('error', reject)
        child.once('exit', () => reject(new Error('fixture exited before ready')))
      })
      const setup = mode === 'wal'
        ? "PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; UPDATE icon_mapping SET page_url='https://example.invalid/wal';"
        : "PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; COMMIT;"
      const uncommitted = mode === 'rollback'
        ? "BEGIN EXCLUSIVE; UPDATE favicon_bitmaps SET image_data=x'0000';"
        : ''
      child.stdin.write(`${setup}\n${uncommitted}\n.print READY\n`)
      await ready
      const before = readFileSync(db)
      const maps = loadFaviconMaps(directory)
      assert.equal(maps.byUrl.size, 1)
      assert.equal(faviconForUrl(maps, `https://example.invalid/${mode === 'wal' ? 'wal' : 'page'}`),
        'data:image/png;base64,iVBORw0KGgo=')
      assert.deepEqual(readFileSync(db), before, 'source database is unchanged')
      assert.equal(child.exitCode, null, 'source browser may stay open')
    } finally {
      child.stdin.end('.quit\n')
      await closed
      rmSync(directory, { recursive: true, force: true })
    }
  })
}
