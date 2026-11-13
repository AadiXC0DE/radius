import assert from 'node:assert/strict'
import test from 'node:test'
import type { MenuItemConstructorOptions } from 'electron'
import { spaceContextMenuItems } from '../../src/main/features/profiles/space-context-menu'
import { parseNativeBrowserShellIntent } from '../../src/shared/native-shell/intents'
import { NATIVE_BROWSER_SHELL_PROTOCOL_VERSION } from '../../src/shared/native-shell/contracts'

test('Space context menu targets the clicked Space and uses existing settings and profile actions', async () => {
  const opened: unknown[] = [], changed: unknown[] = [], themes: string[] = [], icons: string[] = [], removed: string[] = [], deleted: string[] = []
  let exists = true
  const items = spaceContextMenuItems('background-space', {
    space: id => exists && id === 'background-space' ? { profileId: 'one', icon: '🧪' } : null,
    profiles: () => [{ id: 'one', name: 'Work' }, { id: 'two', name: 'Personal' }, { id: 'private', name: 'Private', offTheRecord: true }],
    openThemeEditor: id => themes.push(id),
    openIconEditor: id => icons.push(id),
    removeIcon: id => { removed.push(id) },
    canDelete: () => true, deleteSpace: async id => { deleted.push(id) },
    openSettings: options => opened.push(options), setProfile: async (...args) => { changed.push(args) },
    reportError: error => assert.fail(String(error)), sourceWindowId: 42,
  })
  const click = (item: MenuItemConstructorOptions) => (item.click as () => void)()
  assert.deepEqual(items.map(item => item.label), ['Change Space Icon…', 'Remove icon', 'Rename Space…', 'Edit Theme Color…', 'Set Profile', undefined, 'Delete Space…'])
  click(items[6]); await Promise.resolve()
  assert.deepEqual(deleted, ['background-space'])
  items.slice(0, 4).forEach(click)
  assert.equal(items[1].enabled, true)
  assert.deepEqual(removed, ['background-space'])
  assert.deepEqual(opened, ['rename'].map(spaceEditor => ({
    section: 'spaces', spaceId: 'background-space', profileId: 'one', sourceWindowId: 42, spaceEditor,
  })))
  assert.deepEqual(themes, ['background-space'])
  assert.deepEqual(icons, ['background-space'])
  const profiles = items[4].submenu as MenuItemConstructorOptions[]
  assert.deepEqual(profiles.map(item => item.label), ['Work', 'Personal', undefined, 'New Profile…'])
  assert.equal(profiles[0].checked, true); assert.equal(profiles[1].checked, false)
  click(profiles[0]); assert.equal(changed.length, 0)
  click(profiles[1]); await Promise.resolve()
  assert.deepEqual(changed, [['background-space', 'two']])
  click(profiles[3]); assert.deepEqual(opened.at(-1), { section: 'profiles', createProfile: true, sourceWindowId: 42 })
  exists = false
  click(items[6]); assert.equal(deleted.length, 1)
  click(profiles[1]); items.slice(0, 4).forEach(click); click(profiles[3])
  assert.equal(removed.length, 1)
  assert.equal(changed.length, 1); assert.equal(opened.length, 2); assert.equal(themes.length, 1); assert.equal(icons.length, 1)
})

test('Remove icon rechecks current state, leaves dots alone, and reports failed saves', () => {
  let icon: string | undefined = 'symbol:leaf'
  let removals = 0
  const errors: unknown[] = []
  const failure = new Error('disk full')
  const host = {
    space: () => ({ profileId: 'one', icon }), profiles: () => [],
    openThemeEditor() {}, openIconEditor() {}, openSettings() {},
    setProfile: async () => {}, sourceWindowId: 42,
    canDelete: () => false, deleteSpace: async () => assert.fail('Cannot delete the last Space'),
    removeIcon: () => { removals++; throw failure }, reportError: (error: unknown) => errors.push(error),
  }
  const remove = spaceContextMenuItems('space', host).find(item => item.label === 'Remove icon')!
  const deletion = spaceContextMenuItems('space', host).find(item => item.label === 'Delete Space…')!
  assert.equal(deletion.enabled, false)
  ;(deletion.click as () => void)()
  icon = undefined
  assert.equal(spaceContextMenuItems('space', host).find(item => item.label === 'Remove icon')?.enabled, false)
  ;(remove.click as () => void)()
  assert.equal(removals, 0)
  icon = '🚀'
  ;(remove.click as () => void)()
  assert.equal(removals, 1)
  assert.deepEqual(errors, [failure])
})

test('Space context-menu intent validates its clicked identity and native anchor', () => {
  const value = { protocolVersion: NATIVE_BROWSER_SHELL_PROTOCOL_VERSION, shellId: 'shell', commandId: 'menu',
    sourceRevision: 1, sourceNativeRevision: 1, sourceNativeLayoutRevision: 1,
    action: 'open-space-context-menu', spaceId: 'work', anchorRect: { x: 8, y: 700, width: 28, height: 32 } }
  assert.deepEqual(parseNativeBrowserShellIntent(JSON.stringify(value)), value)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({ ...value, spaceId: '' })), null)
  assert.equal(parseNativeBrowserShellIntent(JSON.stringify({ ...value, anchorRect: { ...value.anchorRect, width: -1 } })), null)
})
