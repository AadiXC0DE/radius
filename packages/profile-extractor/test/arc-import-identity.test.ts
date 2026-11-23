import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { discoverBrowserProfiles } from '../src/index.ts'

function fixture(t: test.TestContext, spaces: Array<{ id: string; name: string; owner: string }>, owners = ['Default', 'Profile 1']) {
  const home = mkdtempSync(join(tmpdir(), 'arc-import-identity-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const root = join(home, 'Library', 'Application Support', 'Arc', 'User Data')
  for (const owner of owners) mkdirSync(join(root, owner), { recursive: true })
  writeFileSync(join(root, 'Local State'), JSON.stringify({ profile: {
    last_used: 'Default', info_cache: Object.fromEntries(owners.map(owner => [owner, { name: owner }])),
  } }))
  writeFileSync(join(dirname(root), 'StorableSidebar.json'), JSON.stringify({ sidebar: { containers: [
    { global: {} }, { items: [], spaces: spaces.map(space => ({ id: space.id, title: space.name,
      profile: space.owner === 'Default' ? { default: {} } : { custom: { _0: { directoryBasename: space.owner } } },
      containerIDs: [],
    })) },
  ] } }))
  return { home, root, discover: () => discoverBrowserProfiles({ homeDir: home, browsers: ['arc'] }) }
}

test('Arc spaces keep sidebar order across profile boundaries, repeated names, and empty spaces', t => {
  const f = fixture(t, [
    { id: 'a', name: 'Work', owner: 'Profile 1' },
    { id: 'b', name: 'Work', owner: 'Default' },
    { id: 'c', name: 'Notes', owner: 'Profile 1' },
  ])
  const result = f.discover()
  assert.deepEqual(result.profiles.map(p => p.workspaceId), ['a', 'b', 'c'])
  assert.deepEqual(result.profiles.map(p => p.profilePath), ['Profile 1', 'Default', 'Profile 1'].map(p => join(f.root, p)))
  assert.ok(result.profiles.every(p => p.pendingTabsSnapshot?.tabs.length === 0))
  assert.equal(result.warnings.length, 0)
})

test('Arc never substitutes Default for a missing workspace owner', t => {
  const f = fixture(t, [{ id: 'missing', name: 'Work', owner: 'Profile 99' }], ['Default'])
  const result = f.discover()
  assert.ok(!result.profiles.some(p => p.workspaceId === 'missing'))
  assert.equal(result.profiles[0]?.profilePath, join(f.root, 'Default'))
  assert.equal(result.warnings[0]?.code, 'arc_workspace_profile_unavailable')
})

test('Arc profile metadata cannot escape the source user-data directory', t => {
  const f = fixture(t, [{ id: 'escape', name: 'Work', owner: '../Other' }], ['Default'])
  mkdirSync(join(dirname(f.root), 'Other'))
  const result = f.discover()
  assert.ok(!result.profiles.some(p => p.workspaceId === 'escape'))
  assert.equal(result.warnings[0]?.code, 'arc_unresolved_space_owner')
})

test('Arc retains profiles with no sidebar spaces rather than dropping their data', t => {
  const f = fixture(t, [{ id: 'a', name: 'Work', owner: 'Profile 1' }])
  const result = f.discover()
  assert.deepEqual(result.profiles.map(p => p.workspaceId ?? 'profile-only'), ['a', 'profile-only'])
  assert.equal(result.profiles[1]?.profilePath, join(f.root, 'Default'))
})
