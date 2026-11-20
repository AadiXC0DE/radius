import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

// Execute the real constructor-restore inspection boundary. Full .41 Radius
// restart coverage separately verifies native pin/group behavior, not a mock.
const source = readFileSync(new URL('../../src/main/windows/create-browser-window.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('window.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['readNativeBrowserTabs', 'readNativeBrowserTabRestoreDiagnostics', 'syncNativeBrowserTabRestore'])
const functions = tree.statements.filter(node => ts.isFunctionDeclaration(node) && node.name && names.has(node.name.text))
assert.equal(functions.length, 3)
const code = ts.transpileModule(functions.map(node => node.getText(tree)).join('\n'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

function inspect(saved: Array<{ id: string; pinned?: boolean }>, native: Array<{ id: number; pinned: boolean; groupId: number }>, diagnostics = {}) {
  const mutations: unknown[] = []
  const warnings: unknown[] = []
  const boundary = vm.runInNewContext(`${code}\nsyncNativeBrowserTabRestore`, { console: { warn: (...args: unknown[]) => warnings.push(args) } })
  boundary({
    getBrowserTabs: () => native,
    getBrowserTabSessionRestoreDiagnostics: () => diagnostics,
    setBrowserTabPinned: (id: number, pinned: boolean) => {
      mutations.push({ id, pinned })
      return { id, pinned }
    },
  }, { tabs: saved })
  return { mutations, warnings }
}

for (const count of [2, 10, 100]) {
  for (const position of new Set([Math.floor(count / 2), count - 1])) {
    test(`native restore is authoritative after pin partitioning (${count} tabs, saved pin index ${position})`, () => {
      const saved = Array.from({ length: count }, (_, index) => ({ id: `saved-${index}`, pinned: index === position }))
      const native = saved.map((tab, index) => ({ id: 61000 + index, pinned: tab.pinned, groupId: tab.pinned ? -1 : 1 }))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned))
      const before = structuredClone(native)
      const result = inspect(saved, native)
      assert.deepEqual(result.mutations, [], 'Do not pair canonical native order with saved array positions')
      assert.deepEqual(native, before, 'Inspection must preserve native pins and group membership')
    })
  }
}

test('ordinary canonical restore remains read-only', () => {
  assert.deepEqual(inspect([{ id: 'a', pinned: true }, { id: 'b' }], [
    { id: 1, pinned: true, groupId: -1 }, { id: 2, pinned: false, groupId: 1 },
  ]).mutations, [])
})

test('skipped native entries report diagnostics without positional fallback mutation', () => {
  const result = inspect([{ id: 'missing', pinned: true }, { id: 'remaining' }], [
    { id: 2, pinned: false, groupId: 1 },
  ], { skippedTabCount: 1, skippedGroupCount: 1 })
  assert.deepEqual(result.mutations, [])
  assert.equal(result.warnings.length, 2)
})
