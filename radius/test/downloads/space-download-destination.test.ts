import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SpaceDownloadDestination } from '../../src/main/features/downloads/space-download-destination'
function item(name = 'report.pdf', save = '') {
  return { saved: save, done: () => {}, getSavePath() { return this.saved }, getFilename() { return name },
    setSavePath(path: string) { this.saved = path }, once(_event: string, listener: () => void) { this.done = listener },
  }
}
test('Space downloads avoid existing files and simultaneous download collisions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'radius-download-test-'))
  try {
    const destination = new SpaceDownloadDestination()
    writeFileSync(join(dir, 'report.pdf'), 'existing')
    const a = item(), b = item()
    destination.apply(a, dir); destination.apply(b, dir)
    assert.equal(a.saved, join(dir, 'report (1).pdf'))
    assert.equal(b.saved, join(dir, 'report (2).pdf'))
    a.done()
    const c = item(); destination.apply(c, dir)
    assert.equal(c.saved, join(dir, 'report (1).pdf'))
    const other = item('../outside.txt'); destination.apply(other, dir)
    assert.equal(other.saved, join(dir, 'outside.txt'))
    const invalid = item('..'); destination.apply(invalid, dir)
    assert.equal(invalid.saved, join(dir, 'download'))
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
test('default destinations and explicit Save As stay native; missing override fails clearly', () => {
  const destination = new SpaceDownloadDestination()
  const normal = item(); destination.apply(normal)
  assert.equal(normal.saved, '')
  const explicit = item('report.pdf', '/explicit/report.pdf'); destination.apply(explicit, '/missing')
  assert.equal(explicit.saved, '/explicit/report.pdf')
  assert.throws(() => destination.apply(normal, '/nonexistent/radius-folder'))
  assert.equal(normal.saved, '')
})
