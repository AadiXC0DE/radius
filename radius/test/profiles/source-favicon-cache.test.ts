import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire, syncBuiltinESMExports } from 'node:module'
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

const FAVICON_SCHEMA = `
  CREATE TABLE icon_mapping(page_url TEXT, icon_id INTEGER);
  CREATE TABLE favicons(id INTEGER);
  CREATE TABLE favicon_bitmaps(icon_id INTEGER, image_data BLOB, width INTEGER);
`

function withFaviconDatabase(sql: string, run: (profilePath: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'favicon-cache-test-'))
  try {
    execFileSync('sqlite3', [join(directory, 'Favicons'), FAVICON_SCHEMA + sql])
    run(directory)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** Counts the sqlite3 reads of favicon rows made while `run` executes. */
function countingFaviconReads(run: () => void): number {
  const childProcess = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process')
  const original = childProcess.execFileSync
  let reads = 0
  childProcess.execFileSync = ((...args: Parameters<typeof original>) => {
    if (String((args[1] as string[] | undefined)?.at(-1)).includes('FROM favicon_bitmaps')) reads++
    return original(...args)
  }) as typeof original
  syncBuiltinESMExports()
  try {
    run()
  } finally {
    childProcess.execFileSync = original
    syncBuiltinESMExports()
  }
  return reads
}

test('icons shared by many pages are read once, however many pages use them', () => {
  // One 700 kB icon on 100 pages. Repeating the image for each page would be
  // 140 MB of hex, more than a single read can return.
  withFaviconDatabase(`
    INSERT INTO favicons VALUES (1);
    INSERT INTO favicon_bitmaps VALUES (1, randomblob(700000), 64);
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 100)
    INSERT INTO icon_mapping SELECT 'https://shared.invalid/page/' || i, 1 FROM n;
  `, (profilePath) => {
    let maps!: ReturnType<typeof loadFaviconMaps>
    const reads = countingFaviconReads(() => { maps = loadFaviconMaps(profilePath) })
    assert.equal(maps.byUrl.size, 100)
    assert.equal(reads, 1)
    const icon = faviconForUrl(maps, 'https://shared.invalid/page/57')
    assert.ok(icon && icon.length > 900_000)
    assert.equal(faviconForUrl(maps, 'https://shared.invalid/never-visited'), icon, 'The origin falls back to its icon')
  })
})

test('a page, its origin and its host each keep their sharpest icon', () => {
  withFaviconDatabase(`
    INSERT INTO favicons VALUES (1), (2), (3);
    INSERT INTO favicon_bitmaps VALUES (1, x'16', 16), (1, x'32', 32), (2, x'64', 64), (3, x'48', 48), (9, x'ff', 512);
    INSERT INTO icon_mapping VALUES
      ('https://www.example.invalid/a', 1), ('https://www.example.invalid/a', 3),
      ('https://www.example.invalid/b', 2), ('https://www.example.invalid/c', 1),
      ('https://orphan.invalid/', 9), ('https://empty.invalid/', 4);
  `, (profilePath) => {
    const maps = loadFaviconMaps(profilePath)
    const icon = (hex: string) => `data:image/png;base64,${Buffer.from(hex, 'hex').toString('base64')}`
    assert.equal(faviconForUrl(maps, 'https://www.example.invalid/a'), icon('48'), 'The widest of a page\'s icons')
    assert.equal(faviconForUrl(maps, 'https://www.example.invalid/c'), icon('32'), 'The widest bitmap of one icon')
    assert.equal(faviconForUrl(maps, 'https://www.example.invalid/elsewhere'), icon('64'), 'The widest icon of the origin')
    assert.equal(faviconForUrl(maps, 'https://example.invalid/elsewhere'), icon('64'), 'The widest icon of the host')
    assert.equal(faviconForUrl(maps, 'https://orphan.invalid/'), undefined, 'A bitmap without a favicon row is not used')
    assert.equal(faviconForUrl(maps, 'https://empty.invalid/'), undefined)
  })
})

test('a cache too large to read is tried once and yields no icons', () => {
  // A single 33 MB image is 66 MB of hex: no retry can make it fit.
  withFaviconDatabase(`
    INSERT INTO favicons VALUES (1);
    INSERT INTO favicon_bitmaps VALUES (1, zeroblob(33 * 1024 * 1024), 64);
    INSERT INTO icon_mapping VALUES ('https://huge.invalid/', 1);
  `, (profilePath) => {
    let maps!: ReturnType<typeof loadFaviconMaps>
    const reads = countingFaviconReads(() => { maps = loadFaviconMaps(profilePath) })
    assert.equal(maps.byUrl.size, 0)
    assert.equal(reads, 1, 'The same copy is not read again by another sqlite3, nor copied again')
  })
})
