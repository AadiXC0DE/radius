import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { spaceIdForProfileSelection, spaceForInitialBrowserWindow } from '../../src/main/features/profiles/window-manager/profile-space-selection'

const spaces = [
  { id: 'space-work-2', profileId: 'work' },
  { id: 'space-home', profileId: 'home' },
  { id: 'space-work-1', profileId: 'work' },
]

test('Profile selection resolves independent Space IDs in saved order', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'work', 'space-home'), 'space-work-2')
  assert.equal(spaceIdForProfileSelection([...spaces].reverse(), 'work', null), 'space-work-1')
})

test('selecting the current Profile preserves its active Space', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'work', 'space-work-1'), 'space-work-1')
})

test('missing Profiles have no Space selection or implicit window fallback', () => {
  assert.equal(spaceIdForProfileSelection(spaces, 'deleted', 'space-home'), null)
  assert.equal(spaceIdForProfileSelection([], 'work', null), null)
})


test('startup uses surviving Spaces when the default profile is unused or its original Space was deleted', () => {
  const saved = spaces.map(space => ({ ...space, name: space.id, color: 'blue' as const, createdAtMs: 1 }))
  assert.equal(spaceForInitialBrowserWindow(saved, 'deleted-space', 'unused')?.id, 'space-work-2')
  assert.equal(spaceForInitialBrowserWindow(saved, undefined, 'home')?.id, 'space-home')
  assert.equal(spaceForInitialBrowserWindow(saved, 'space-work-1', 'unused')?.id, 'space-work-1')
  assert.equal(spaceForInitialBrowserWindow([], undefined, 'unused'), null)
})


test('implicit browser routing uses a populated profile while explicit unused profiles are never substituted', () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const names = new Set(['resolveProfileId', 'openProfileWindow'])
  const declarations = tree.statements.filter(node => ts.isFunctionDeclaration(node) && names.has(node.name?.text ?? ''))
  const code = ts.transpileModule(declarations.map(node => node.getText(tree)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const context = vm.createContext({
    isPrivateBrowsingProfileId: () => false,
    profileWindowManager: { getFocusedWindowProfileId: () => null,
      focusOrCreateProfileWindow: () => { throw new Error('Must not create a Space implicitly') } },
    profileRegistry: { getDefaultProfileId: () => 'unused', getProfile: (id: string) => ({ id }) },
    spaceRegistry: { list: () => [{ id: 'work-space', profileId: 'work' }] },
    spaceForInitialBrowserWindow,
  })
  vm.runInContext(code, context)
  assert.equal(vm.runInContext('resolveProfileId()', context), 'work')
  assert.equal(vm.runInContext('resolveProfileId("unused")', context), 'unused')
  assert.throws(() => vm.runInContext('openProfileWindow("unused")', context), /Choose it for a new or existing Space/)
})
