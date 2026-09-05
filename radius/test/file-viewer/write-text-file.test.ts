import assert from 'node:assert/strict'
import { chmod, lstat, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES } from '../../src/shared/files/contracts.ts'
import { textFileRevision, writeBrowserShellTextFile } from '../../src/main/lib/files/write-text-file.ts'

test('file saves preserve UTF-8, BOMs, UTF-16, CRLF and executable permissions', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-edit-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const formats = [
    (text: string) => Buffer.from(text),
    (text: string) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text)]),
    (text: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]),
    (text: string) => Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]),
  ]
  for (const [index, encode] of formats.entries()) {
    const path = join(directory, `${index}.txt`)
    const original = encode('before\r\n')
    await writeFile(path, original)
    await chmod(path, 0o755)
    const result = await writeBrowserShellTextFile({ path, content: 'après 😀\r\n', expectedRevision: textFileRevision(original)! })
    assert.equal(result.success, true)
    const saved = await readFile(path)
    assert.deepEqual(saved, encode('après 😀\r\n'))
    assert.equal((await stat(path)).mode & 0o777, 0o755)
    if (result.success) {
      assert.equal(result.revision, textFileRevision(saved))
      assert.equal(result.sizeBytes, saved.length)
    }
  }
  assert.equal((await readdir(directory)).length, formats.length)
})

test('conflicts never overwrite external changes, including same-size edits', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-edit-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'file.txt')
  await writeFile(path, 'other')
  const result = await writeBrowserShellTextFile({ path, content: 'mine', expectedRevision: textFileRevision(Buffer.from('first'))! })
  assert.equal(result.success, false)
  if (!result.success) assert.equal(result.conflict, true)
  assert.equal(await readFile(path, 'utf8'), 'other')
})

test('concurrent saves of one revision have exactly one winner', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-edit-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'file.txt')
  await writeFile(path, 'original')
  const expectedRevision = textFileRevision(Buffer.from('original'))!
  const results = await Promise.all(['first', 'second'].map((content) => writeBrowserShellTextFile({ path, content, expectedRevision })))
  assert.equal(results.filter((result) => result.success).length, 1)
  assert.equal(results.filter((result) => !result.success && result.conflict).length, 1)
  assert.ok(['first', 'second'].includes(await readFile(path, 'utf8')))
  assert.deepEqual(await readdir(directory), ['file.txt'])
})

test('saving a symlink updates its target without replacing the link', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-edit-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const target = join(directory, 'target.txt')
  const path = join(directory, 'link.txt')
  await writeFile(target, 'original')
  await symlink(target, path)
  const result = await writeBrowserShellTextFile({ path, content: 'saved', expectedRevision: textFileRevision(Buffer.from('original'))! })
  assert.equal(result.success, true)
  assert.equal((await lstat(path)).isSymbolicLink(), true)
  assert.equal(await readFile(target, 'utf8'), 'saved')
})

test('rejects missing, non-regular, oversized, invalid text and incomplete requests', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-edit-'))
  context.after(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'file.txt')
  const expectedRevision = textFileRevision(Buffer.from('original'))!
  await writeFile(path, 'original')
  for (const request of [
    { path: 'relative.txt', content: '', expectedRevision },
    { path, content: 'save', expectedRevision: '' },
    { path: directory, content: 'save', expectedRevision },
    { path: join(directory, 'missing'), content: 'save', expectedRevision },
    { path, content: '\0', expectedRevision },
    { path, content: '\ud800', expectedRevision },
    { path, content: 'é'.repeat(BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES), expectedRevision },
  ]) {
    assert.equal((await writeBrowserShellTextFile(request)).success, false)
    assert.equal(await readFile(path, 'utf8'), 'original')
  }
  const oversized = Buffer.alloc(BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES + 1, 'a')
  await writeFile(path, oversized)
  assert.equal((await writeBrowserShellTextFile({ path, content: 'truncated', expectedRevision: textFileRevision(oversized)! })).success, false)
  assert.deepEqual(await readFile(path), oversized)
})

test('only lossless text snapshots receive editable revisions', () => {
  assert.ok(textFileRevision(Buffer.alloc(0)))
  assert.ok(textFileRevision(Buffer.from('hello 😀')))
  assert.equal(textFileRevision(Buffer.from([0xc3, 0x28])), null)
  assert.equal(textFileRevision(Buffer.from([0, 1, 2])), null)
  assert.equal(textFileRevision(Buffer.from([0xff, 0xfe, 0x61])), null)
})
