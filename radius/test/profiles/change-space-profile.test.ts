import assert from 'node:assert/strict'
import test from 'node:test'
import { commitSpaceProfileChange } from '../../src/main/features/profiles/registry/change-space-profile'
import type { BrowserShellProfileTabSessionSnapshot, BrowserShellProfileWindowSession } from '../../src/shared/tabs/tab-session'
const window = (id: string): BrowserShellProfileWindowSession => ({ id, updatedAt: 1,
  tabs: [{ id: 'tab-1', browserTabId: 17, url: 'https://example.test', pinned: true, restoreToken: 'source-only' }],
  groups: [], activeTabId: 'tab-1' })
test('profile reassignment preserves tabs and unrelated destination windows before committing metadata', () => {
  const source = window('legacy-window')
  let target: BrowserShellProfileTabSessionSnapshot | null = { version: 3, windows: [window('target-existing')], lastActiveWindowId: 'target-existing' }
  let committed = false
  const moved = commitSpaceProfileChange({ spaceId: 'reading', previousProfileId: 'personal', profileId: 'work', windows: [source] }, {
    read: () => target,
    write: (id, snapshot) => { assert.equal(id, 'work'); assert.equal(committed, false); target = snapshot; return true },
    commitProfile: () => { assert.equal(target?.windows.length, 2); committed = true },
  })
  assert.equal(committed, true)
  assert.equal(moved[0].window.id, 'space:reading:migrated-legacy-window')
  assert.equal(moved[0].window.tabs[0].pinned, true)
  assert.equal(moved[0].window.tabs[0].restoreToken, undefined)
  assert.equal(source.tabs[0].restoreToken, 'source-only')
  assert.equal(target?.lastActiveWindowId, 'target-existing')
})
test('failed destination write never changes profile ownership or touches source data', () => {
  assert.throws(() => commitSpaceProfileChange({ spaceId: 'reading', previousProfileId: 'personal', profileId: 'work', windows: [window('a')] }, {
    read: () => null, write: () => false, commitProfile: () => assert.fail('must not commit'),
  }), /original tabs are preserved/)
})
test('failed catalog commit restores the previous destination snapshot', () => {
  const original = { version: 3 as const, windows: [window('other')], lastActiveWindowId: 'other' }
  let state: BrowserShellProfileTabSessionSnapshot | null = original
  assert.throws(() => commitSpaceProfileChange({ spaceId: 'reading', previousProfileId: 'personal', profileId: 'work', windows: [window('a')] }, {
    read: () => state, write: (_id, snapshot) => { state = snapshot; return true }, commitProfile: () => { throw new Error('disk full') },
  }), /disk full/)
  assert.equal(state, original)
})
test('profile limits reject a transfer before native normalization can truncate windows', () => {
  assert.throws(() => commitSpaceProfileChange({ spaceId: 'reading', previousProfileId: 'personal', profileId: 'work', windows: [window('a')] }, {
    read: () => ({ version: 3, windows: Array.from({ length: 50 }, (_, i) => window(`existing-${i}`)), lastActiveWindowId: null }),
    write: () => assert.fail('must not write'), commitProfile: () => assert.fail('must not commit'),
  }), /too many saved windows/)
})
