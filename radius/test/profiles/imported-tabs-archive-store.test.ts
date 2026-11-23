import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import ts from 'typescript'
import * as encoding from '../../src/main/lib/encoding/safe-utf8'
import type { BrowserShellImportedTabsSnapshot } from '../../src/shared/profiles/contracts'

test('group-only recovery archives are written to disk, while empty snapshots are not', t => {
  const root = mkdtempSync(join(tmpdir(), 'radius-group-archive-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = readFileSync(new URL('../../src/main/features/profiles/import/imported-tabs-archive-store.ts', import.meta.url), 'utf8')
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {} as typeof import('../../src/main/features/profiles/import/imported-tabs-archive-store')
  const dependencies: Record<string, unknown> = {
    electron: { app: { getPath: () => root } }, 'node:path': { join },
    '@main/lib/encoding/safe-utf8': encoding,
  }
  runInNewContext(code, { exports, console, require: (id: string) => {
    assert.ok(Object.hasOwn(dependencies, id), id)
    return dependencies[id]
  } })
  const snapshot: BrowserShellImportedTabsSnapshot = { version: 1, tabs: [], activeTabIndex: null,
    groups: [{ id: 'empty', name: 'Empty folder', collapsed: true, createdAt: 1, tabIndexes: [] }] }
  assert.equal(exports.writeImportedTabsArchive('profile', snapshot), true)
  assert.deepEqual(JSON.parse(readFileSync(exports.importedTabsArchivePath('profile'), 'utf8')), snapshot)
  assert.equal(exports.writeImportedTabsArchive('profile', { ...snapshot, groups: [] }), false)
  assert.deepEqual(JSON.parse(readFileSync(exports.importedTabsArchivePath('profile'), 'utf8')), snapshot)
})
