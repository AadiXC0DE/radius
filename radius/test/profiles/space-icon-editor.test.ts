import assert from 'node:assert/strict'
import test from 'node:test'
import { openSpaceIconEditor } from '../../src/main/features/profiles/space-icon-editor'
import type { BrowserShellSpace } from '../../src/shared/profiles/spaces'

function fixture() {
  let space: BrowserShellSpace | null = { id: 'clicked', profileId: 'profile', name: 'Work', color: 'blue', icon: '🧪', createdAtMs: 1 }
  let destroyed = false, saves = 0, closes = 0, opens = 0
  let choose: (icon: string) => void = () => assert.fail('Picker not open')
  const failures: unknown[] = []
  const open = () => openSpaceIconEditor({
    window: { isDestroyed: () => destroyed, getNativeWindowHandle: () => Buffer.alloc(8) },
    spaceId: 'clicked', registry: {
      get: id => { assert.equal(id, 'clicked'); return space },
      update: (id, update) => {
        assert.equal(id, 'clicked'); assert(space)
        space = { ...space, icon: update.icon as string }; return space
      },
    },
    bridge: {
      showSpaceIconEditor: (_handle, icon, callback) => {
        assert.equal(icon, space?.icon ?? ''); choose = callback; opens++; return true
      },
      closeSpaceIconEditor: () => { closes++; return true },
    },
    saved: () => { saves++ }, reportError: error => failures.push(error),
  })
  return { open, choose: (icon: string) => choose(icon), remove: () => { space = null }, destroy: () => { destroyed = true },
    read: () => ({ space, saves, closes, opens, failures }) }
}

test('standalone icon choice saves only the clicked Space and publishes immediately', () => {
  const f = fixture()
  assert.equal(f.open(), true)
  assert.equal(f.read().saves, 0, 'Opening or cancelling does not change the icon')
  for (const icon of ['🚀', 'symbol:leaf', '', '👩🏽‍💻']) {
    f.choose(icon)
    assert.equal(f.read().space?.icon, icon)
  }
  f.choose('not an icon'); f.choose('symbol:../invalid')
  assert.equal(f.read().saves, 4)
  assert.deepEqual(f.read().failures, [])
})

test('deleted Spaces and closed hosts cannot be changed by an open icon picker', () => {
  for (const invalidation of ['remove', 'destroy'] as const) {
    const f = fixture(); assert(f.open())
    f[invalidation](); f.choose('🚀')
    assert.equal(f.read().closes, 1)
    assert.equal(f.read().saves, 0)
    assert.equal(f.open(), false)
    assert.equal(f.read().opens, 1)
  }
})
