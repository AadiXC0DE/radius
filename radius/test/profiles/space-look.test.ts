import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultSpaceLook, parseSpaceLook } from '../../src/shared/profiles/space-look'
import { SpaceLookProjection, spaceLookUsesDarkAppearance } from '../../src/main/features/native-shell/space-look-projection'
import { sanitizeNativeBrowserShellState } from '../../src/shared/native-shell/sanitize'

test('look parser rejects non-finite, out-of-range and malformed colors', () => {
  const look = defaultSpaceLook()
  for (const patch of [{ transparency: -0.1 }, { grain: Infinity }, { colors: [] }, { colors: Array(4).fill(look.colors[0]) }, { colors: [{ hex: 'red', x: 0, y: 0 }] }, { appearance: 'unknown' }]) assert.equal(parseSpaceLook({ ...look, ...patch }), null)
  const copy = parseSpaceLook(look)!
  copy.colors[0].x = 0.9
  assert.notEqual(copy.colors[0].x, look.colors[0].x)
})
test('new tabs shift colors; focus, closing, and repeated publication do not', () => {
  const projection = new SpaceLookProjection(), look = defaultSpaceLook()
  look.colors.push({ hex: '#123456', x: 0.7, y: 0.8 }); look.shiftWithTabs = true
  assert.deepEqual(projection.resolve(look, [1, 2]), look)
  const added = projection.resolve(look, [1, 2, 3])
  assert.notDeepEqual(added.colors, look.colors)
  assert.deepEqual(projection.resolve(look, [3, 1, 2]), added)
  assert.deepEqual(projection.resolve(look, [1, 2]), added)
  assert.deepEqual(projection.resolve({ ...look, shiftWithTabs: false }, [1, 2, 4]).colors, look.colors)
  assert.deepEqual(projection.resolve(look, [1, 2, 4]).colors, look.colors, "enabling shift does not replay disabled tab creation")
})
test('site tint is reversible presentation and preserves the saved palette', () => {
  const projection = new SpaceLookProjection(), look = defaultSpaceLook()
  look.takeSiteColor = true
  assert.equal(projection.resolve(look, [], '#abcdef').colors[0].hex, '#ABCDEF')
  assert.deepEqual(projection.resolve(look, [], null), look)
  assert.deepEqual(projection.resolve(look, [], 'url(https://bad)'), look)
})
test('native boundary retains valid icons and look while dropping invalid metadata', () => {
  const look = defaultSpaceLook()
  const state = sanitizeNativeBrowserShellState({ shellId: 'test', spaceLook: look, spaces: [{ id: 'a', name: 'A', icon: '🧪', color: '#123456', active: true }] } as never)
  assert.deepEqual(state.spaceLook, look)
  assert.equal(state.spaces[0].icon, '🧪')
  assert.equal(sanitizeNativeBrowserShellState({ ...state, spaceLook: { ...look, grain: 3 } } as never).spaceLook, undefined)
})

test('private chrome stays dark while ordinary Spaces inherit and clear overrides', () => {
  const look = defaultSpaceLook()
  for (const appearance of ['inherit', 'light', 'dark'] as const) {
    for (const appDark of [false, true]) {
      assert.equal(spaceLookUsesDarkAppearance({ ...look, appearance }, appDark, true), true)
      assert.equal(spaceLookUsesDarkAppearance({ ...look, appearance }, appDark, false), appearance === 'inherit' ? appDark : appearance === 'dark')
    }
  }
  assert.equal(spaceLookUsesDarkAppearance(null, false, true), true)
  assert.equal(spaceLookUsesDarkAppearance(null, false, false), false, 'removing an override returns to the app appearance')
})
