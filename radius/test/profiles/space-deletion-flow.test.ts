import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { SpaceRegistry, type SpaceStoreData } from '../../src/main/features/profiles/registry/space-registry'

const source = readFileSync(new URL('../../src/main/index.ts', import.meta.url), 'utf8')
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
let initializer: ts.Expression | undefined
function visit(node: ts.Node): void {
  if (ts.isPropertyAssignment(node) && node.name.getText(tree) === 'deleteSpace') initializer = node.initializer
  ts.forEachChild(node, visit)
}
visit(tree)
assert(initializer, 'production Space deletion handler must exist')
const code = ts.transpileModule(`const deleteSpace = ${initializer.getText(tree)}; deleteSpace`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const deletion = tree.statements.find(statement => ts.isFunctionDeclaration(statement) && statement.name?.text === 'deleteBrowserSpace')
assert(deletion, 'production Space deletion implementation must exist')
const deletionCode = ts.transpileModule(deletion.getText(tree), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText

function fixture(accept = true) {
  const profiles = ['personal', 'work'].map(id => ({ id, name: id, avatar: '', partition: `persist:${id}`, createdAtMs: 1 }))
  let data: SpaceStoreData | null = null
  const registry = new SpaceRegistry({ profiles: () => profiles, load: () => data, save: next => { data = next } })
  registry.list()
  const snapshot = { id: registry.newWindowSessionId('work') }
  const window = { id: 1, isDestroyed: () => false }
  const cleared: string[] = [], forgotten: unknown[] = [], directories: unknown[] = []
  const deleting = new Set<string>()
  const remove = vm.runInNewContext(`${deletionCode}\n${code}`, {
    confirmSpaceDeletion: async (id: string, actions: { remove(id: string): Promise<void> }) => actions.remove(id),
    refreshNativeProfileSpaces() {}, refreshApplicationMenu() {}, refreshSettingsWindow() {},
    spaceRegistry: registry, deletingSpaceIds: deleting,
    readTabSessionProfile: (id: string) => { assert.equal(id, 'work'); return { windows: [snapshot] } },
    BrowserWindow: { getAllWindows: () => [window] }, spaceForWindow: () => registry.get('work'),
    closeProfileSpaceMember: async (target: unknown) => { assert.equal(target, window); return accept },
    removeTabSessionWindow: (profile: string, session: string) => { assert.equal(profile, 'work'); cleared.push(session) },
    getSpaceSessionRouter: () => ({ forget: (reference: unknown) => forgotten.push(reference) }),
    getSpaceDownloadSettings: () => ({ set: (id: string, directory: unknown) => directories.push([id, directory]) }),
  }) as (id: string) => Promise<void>
  return { registry, remove, profiles, snapshot, cleared, forgotten, directories, deleting,
    reload: () => new SpaceRegistry({ profiles: () => profiles, load: () => data, save() {} }) }
}

test('deleting a profile’s last Space clears only that Space’s sessions and retains the Profile', async () => {
  const f = fixture()
  await f.remove('work')
  assert.equal(f.registry.get('work'), null)
  assert.equal(f.reload().get('work'), null)
  assert.equal(f.reload().list()[0].profileId, 'personal')
  assert.deepEqual(f.profiles.map(profile => profile.partition), ['persist:personal', 'persist:work'])
  assert.deepEqual(f.cleared, [f.snapshot.id])
  assert.equal(f.forgotten.length, 1)
  assert.deepEqual(f.directories, [['work', null]])
  assert.equal(f.deleting.size, 0)
})

test('native close veto preserves the last Space, sessions and download settings for its profile', async () => {
  const f = fixture(false)
  await f.remove('work')
  assert.equal(f.reload().get('work')?.profileId, 'work')
  assert.deepEqual(f.cleared, [])
  assert.deepEqual(f.forgotten, [])
  assert.deepEqual(f.directories, [])
  assert.equal(f.deleting.size, 0)
})
