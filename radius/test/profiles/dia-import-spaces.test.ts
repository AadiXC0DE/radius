import assert from 'node:assert/strict'
import test from 'node:test'
import { expandDiaImportSpaces } from '../../src/main/features/profiles/import/dia-import-spaces'
import { diaSpaceLook } from '../../src/main/features/settings/import-data/appearance'
import type { DiscoveredBrowserImportProfile, BrowserShellImportedTabsSnapshot } from '../../src/shared/profiles/contracts'

const snapshot = (title: string): BrowserShellImportedTabsSnapshot => ({ version: 1, tabs: [{ url: 'https://example.test', title, pinned: true }], groups: [], activeTabIndex: 0 })
const profile: DiscoveredBrowserImportProfile = { id: 'dia', browser: 'dia', browserName: 'Dia', profileName: 'Default',
  profilePath: '/fixture/Default', supportedSurfaces: ['tabs'], availability: [], warnings: [] }
const tree = { snapshot: snapshot('Combined'), spaces: [
  { id: 'work', name: 'Work', theme: 'pink', snapshot: snapshot('Work tab') },
  { id: 'home', name: 'Home', theme: 'green', snapshot: snapshot('Home tab') },
] }

test('Dia expands to its actual spaces without assigning every space the combined tree', () => {
  const result = expandDiaImportSpaces([profile], new Map([[profile.profilePath, tree]]))
  assert.deepEqual(result.map(item => item.workspaceName), ['Work', 'Home'])
  assert.deepEqual(result.map(item => item.pendingImportedTabsSnapshot?.tabs[0].title), ['Work tab', 'Home tab'])
  const colors = result.map(item => diaSpaceLook(tree.spaces.find(space => space.id === item.workspaceId)?.theme)?.colors[0].hex)
  assert.deepEqual(colors, ['#E89BC0', '#7BD3A0'])
  assert.equal(new Set(result.map(item => item.id)).size, 2)
})
test('a selected Dia space never expands to other unselected spaces', () => {
  const result = expandDiaImportSpaces([{ ...profile, workspaceId: 'home' }], new Map([[profile.profilePath, tree]]))
  assert.deepEqual(result.map(item => item.workspaceName), ['Home'])
  assert.throws(() => expandDiaImportSpaces([{ ...profile, workspaceId: 'removed' }], new Map([[profile.profilePath, tree]])), /no longer available/)
})
test('missing source metadata retains the existing profile and invents no spaces', () => {
  assert.deepEqual(expandDiaImportSpaces([profile], new Map()), [profile])
  const arc = { ...profile, browser: 'arc' as const }
  assert.deepEqual(expandDiaImportSpaces([arc], new Map([[profile.profilePath, tree]])), [arc])
})
