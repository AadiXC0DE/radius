import assert from 'node:assert/strict'
import test from 'node:test'
import { openSpaceThemeEditor } from '../../src/main/features/profiles/space-theme-editor'
import { defaultSpaceLook, parseSpaceLook } from '../../src/shared/profiles/space-look'
import type { SpaceThemeEditorAction } from '../../src/main/features/settings/native-settings-bridge'

test('Sidebar theme editor previews, commits and clears only the clicked Space', () => {
  const initial = defaultSpaceLook('blue'), changed = defaultSpaceLook('red')
  let callback: (action: SpaceThemeEditorAction) => void = () => assert.fail('No editor callback')
  let saved = initial, preview: unknown = null, exists = true, closed = false
  let refreshes = 0, saves = 0
  const result = openSpaceThemeEditor({
    window: { isDestroyed: () => false, getNativeWindowHandle: () => Buffer.alloc(8) },
    spaceId: 'clicked', registry: {
      get: id => { assert.equal(id, 'clicked'); return exists ? { id, profileId: 'profile', name: 'Work', color: 'blue', look: saved, createdAtMs: 1 } : null },
      previewLook: (id, look) => { assert.equal(id, 'clicked'); preview = look },
      update: (id, update) => { assert.equal(id, 'clicked'); saved = parseSpaceLook(update.look)!; return { id, profileId: 'profile', name: 'Work', color: 'blue', look: saved, createdAtMs: 1 } },
    },
    bridge: {
      showSpaceThemeEditor: (_handle, look, onAction) => { assert.deepEqual(look, initial); callback = onAction; return true },
      closeSpaceThemeEditor: () => { closed = true; callback({ type: 'preview', look: null }); return true },
    },
    refresh: () => { refreshes++ }, saved: () => { saves++ }, reportError: error => assert.fail(String(error)),
  })
  assert.equal(result, true)
  callback({ type: 'preview', look: changed })
  assert.deepEqual(preview, changed); assert.deepEqual(saved, initial)
  callback({ type: 'commit', look: changed })
  assert.deepEqual(saved, changed); assert.equal(preview, null); assert.equal(saves, 1)
  callback({ type: 'preview', look: initial })
  callback({ type: 'preview', look: null })
  assert.deepEqual(saved, changed); assert.equal(preview, null)
  exists = false
  callback({ type: 'preview', look: initial })
  assert.equal(closed, true); assert.equal(saves, 1); assert.equal(refreshes, 5)
})
