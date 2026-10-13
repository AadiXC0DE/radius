import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { SpaceRegistry } from '../../src/main/features/profiles/registry/space-registry'
import { tabSessionSnapshotForProfileWindow, type BrowserShellProfileTabSessionSnapshot } from '../../src/shared/tabs/tab-session'

test('an explicit new window never falls back to another Space within the same Profile', () => {
  const saved: BrowserShellProfileTabSessionSnapshot = { version: 3, lastActiveWindowId: 'space:old:window',
    windows: [{ id: 'space:old:window', updatedAt: 1, activeTabId: 'old', groups: [],
      tabs: [{ id: 'old', url: 'https://example.test/old-space' }] }] }
  assert.equal(tabSessionSnapshotForProfileWindow(saved, 'space:new:window'), null)
  assert.equal(tabSessionSnapshotForProfileWindow(saved, 'missing-legacy-window'), null)
  assert.equal(tabSessionSnapshotForProfileWindow(saved, 'space:old:window')?.tabs[0].id, 'old')
  assert.equal(tabSessionSnapshotForProfileWindow(saved)?.tabs[0].id, 'old', 'legacy profile-only lookups still choose the active window')
})

test('confirmed creation persists one Space and retries selection without duplicating it', async () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function createBrowserSpace(')
  const end = source.indexOf('\nfunction beginBrowserSpaceCreation', start)
  assert(start >= 0 && end > start)
  const code = ts.transpileModule(source.slice(start, end), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  let writes = 0, attempts = 0, fail = true
  const profile = { id: 'work', name: 'Work', avatar: '', partition: 'persist:work', createdAtMs: 1 }
  const spaceRegistry = new SpaceRegistry({ profiles: () => [profile], load: () => null, save() { writes++ } })
  spaceRegistry.list(); writes = 0
  const input = { profileId: 'work', name: 'Research', color: 'purple' }
  const window = { id: 1 }
  const context = vm.createContext({ spaceRegistry, createdSpaceDrafts: new Map(),
    spaceForWindow: () => spaceRegistry.get('work'), getWindowContext: () => ({ mode: 'browser' }),
    refreshNativeProfileSpaces() {}, selectBrowserSpace: async (source: unknown, id: string) => {
      assert.equal(source, window); assert.notEqual(id, 'work'); attempts++
      if (fail) throw new Error('Cannot show window')
    },
    window, input,
  })
  vm.runInContext(code, context)
  await assert.rejects(vm.runInContext('createBrowserSpace(window, input, "draft-1")', context), /Cannot show window/)
  assert.equal(writes, 1)
  assert.equal(spaceRegistry.list().length, 2)
  fail = false
  const created = await vm.runInContext('createBrowserSpace(window, input, "draft-1")', context)
  assert.equal(created.profileId, 'work')
  assert.equal(writes, 1)
  assert.equal(attempts, 2)
  await assert.rejects(vm.runInContext('createBrowserSpace(window, {...input, name:"Different"}, "draft-1")', context), /already created/)
  assert.equal(writes, 1)
})

test('startup restores only the selected Space, even with several windows in the shared Profile', async () => {
  const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function restoreInitialBrowserWindows(')
  const end = source.indexOf('\nasync function ', start + 1)
  assert(start >= 0 && end > start)
  // Parse the declaration range so subsequent non-async declarations are not included.
  const tree = ts.createSourceFile('main.ts', source.slice(start, end), ts.ScriptTarget.Latest, true)
  const declaration = tree.statements[0]
  const code = ts.transpileModule(declaration.getText(tree), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const registry = new SpaceRegistry({ profiles: () => [{ id: 'work', name: 'Work', avatar: '', partition: 'persist:work', createdAtMs: 1 }],
    load: () => null, save() {} })
  const selected = registry.create({ profileId: 'work', name: 'Research', color: 'purple' })
  const ownId = registry.newWindowSessionId(selected.id)
  const windows = [{ id: 'legacy', tabs: [] }, { id: ownId, tabs: [] }]
  const restored: string[] = []
  const context = vm.createContext({ startupDebug() {}, restoreUpdateRestartBrowserWindows: async () => false,
    readLastActiveSpace: () => selected.id, spaceRegistry: registry, resolveProfileId: () => 'work',
    readTabSessionWindows: (id: string) => { assert.equal(id, 'work'); return windows },
    restoreProfileBrowserWindows: async (id: string, rows: typeof windows) => {
      assert.equal(id, 'work'); restored.push(...rows.map(row => row.id))
    }, createAndRegisterManagedWindow() { throw new Error('Should restore the selected Space') },
  })
  vm.runInContext(code, context)
  await vm.runInContext('restoreInitialBrowserWindows()', context)
  assert.deepEqual(restored, [ownId])
})
