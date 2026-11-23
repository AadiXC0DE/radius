import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cpSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TestContext } from 'node:test'

export const corpusRoot = join(dirname(fileURLToPath(import.meta.url)), 'upstream-import')
export const manifest = JSON.parse(readFileSync(join(corpusRoot, 'manifest.json'), 'utf8')) as {
  schema: number; syntheticOnly: boolean
  sources: Record<'ardia' | 'yab', { revision: string; repository: string }>
  files: Record<string, { bytes: number; sha256: string }>
}

export function hashTree(root: string): Record<string, string> {
  const files: Record<string, string> = {}
  function walk(relative: string): void {
    for (const name of readdirSync(join(root, relative)).sort()) {
      const path = join(relative, name), full = join(root, path), stat = lstatSync(full)
      assert.ok(!stat.isSymbolicLink(), `Fixture symlink forbidden: ${path}`)
      if (stat.isDirectory()) walk(path)
      else { assert.ok(stat.isFile()); files[path] = createHash('sha256').update(readFileSync(full)).digest('hex') }
    }
  }
  walk('')
  return files
}

export function verifyCorpus(): void {
  assert.equal(manifest.schema, 1)
  assert.equal(manifest.syntheticOnly, true)
  assert.equal(manifest.sources.ardia.revision, '7680d16979b3df05ea568933516e5fe4bfdcd540')
  assert.equal(manifest.sources.yab.revision, '5a9b57a94cdfbc9bb181b8bab26c1f0611ddf245')
  const actual = hashTree(corpusRoot)
  delete actual['manifest.json']
  assert.deepEqual(actual, Object.fromEntries(Object.entries(manifest.files).map(([path, entry]) => [path, entry.sha256])))
  for (const [path, entry] of Object.entries(manifest.files)) assert.equal(lstatSync(join(corpusRoot, path)).size, entry.bytes, path)
}

export function scratch(t: TestContext): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'radius-import-corpus-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}

/** Readers see disposable copies only; SQLite must never checkpoint the checked-in WAL. */
export function ardiaFixture(t: TestContext): { root: string; home: string; support: string } {
  const temporary = mkdtempSync(join(realpathSync(tmpdir()), 'radius-import-corpus-'))
  const root = join(temporary, 'ardia')
  cpSync(join(corpusRoot, 'ardia/packages/import/fixtures'), root, { recursive: true })
  const before = hashTree(root)
  t.after(() => {
    try { assert.deepEqual(hashTree(root), before, 'Import readers must leave every source byte and file untouched') }
    finally { rmSync(temporary, { recursive: true, force: true }) }
  })
  return { root, home: join(root, 'home'), support: join(root, 'home/Library/Application Support') }
}

/** Resolve only beneath a known synthetic root, never against HOME or discovery defaults. */
export function fixturePath(root: string, path: string): string {
  const result = resolve(root, path)
  assert.ok(result.startsWith(`${resolve(root)}/`), 'Fixture path escaped synthetic root')
  return result
}

export function bookmarkUrls(nodes: readonly { url?: string; children?: unknown[] }[]): string[] {
  return nodes.flatMap(node => node.url ? [node.url] : bookmarkUrls((node.children ?? []) as typeof nodes))
}
