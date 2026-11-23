import assert from 'node:assert/strict'
import test from 'node:test'
import { mapArcImportPresentation } from '../../src/main/features/profiles/import/arc-import-presentation'
import { parseSpaceLook } from '../../src/shared/profiles/space-look'
import { parseSpaceIcon } from '../../src/shared/profiles/spaces'

type Json = Record<string, unknown>
const rgb = (red: number, green: number, blue: number, alpha = 1): Json => ({ red, green, blue, alpha })
const background = (kind: string, config: Json): Json => ({ style: { color: { _0: { [kind]: { _0: config } } } } })
const basic = (color: Json): Json => background('basicColor', { color })
const source = (theme?: Json, extra: Json = {}): Json => ({ format: 'arc-presentation-v1', spaceId: 's', profileDirectoryName: 'Default', ...(theme ? { theme } : {}), ...extra })
const single = (value: Json, extra: Json = {}): Json => ({ background: { single: { _0: value } }, ...extra })
const codes = (result: { warnings: { code: string }[] }): string[] => result.warnings.map(w => w.code)

test('Arc Space mapping: opaque basic RGB and emoji produce valid native look/icon without mutations', () => {
  const input = source(single(basic(rgb(0.5, 0.25, 1)), { windowAppearance: { single: { _0: 'dark' } } }), { emoji: '👩🏽‍💻' })
  const before = structuredClone(input), mapped = mapArcImportPresentation(input)
  assert.deepEqual(mapped.look, { appearance: 'dark', colors: [{ hex: '#8040FF', x: 0.38, y: 0.25 }], glass: false, transparency: 0, grain: 0, shiftWithTabs: false, takeSiteColor: false, drawings: 'none' })
  assert.equal(mapped.icon, '👩🏽‍💻')
  assert.deepEqual(parseSpaceLook(mapped.look), mapped.look)
  assert.equal(parseSpaceIcon(mapped.icon), mapped.icon)
  assert.deepEqual(mapped.warnings, [])
  assert.deepEqual(input, before)
})

test('Arc Space mapping: gradient base order and third overlay color retained with honest rendering warning', () => {
  const theme = single(background('blendedGradient', { baseColors: [rgb(1, 0, 0), rgb(0, 1, 0)], overlayColors: [rgb(1, 1, 1), rgb(0, 0, 1)],
    modifiers: { intensityFactor: 0.75, noiseFactor: 0.3, overlay: 'grain' }, translucencyStyle: 'light' }))
  const mapped = mapArcImportPresentation(source(theme))
  assert.deepEqual(mapped.look!.colors.map(c => c.hex), ['#FF0000', '#00FF00', '#0000FF'])
  assert.equal(mapped.look!.grain, 0.3)
  assert.equal(mapped.look!.glass, true)
  assert.equal(mapped.look!.appearance, 'light')
  assert.ok(codes(mapped).includes('arc_theme_intensity_unsupported'))
  assert.ok(codes(mapped).includes('arc_theme_rendering_approximated'))
  assert.ok(parseSpaceLook(mapped.look))
})

test('Arc Space mapping: auto two-palette source uses requested current appearance and reports static destination', () => {
  const theme = { background: { appearanceBased: { light: basic(rgb(1, 1, 1)), dark: basic(rgb(0, 0, 0)) } }, windowAppearance: { appearanceBased: { light: 'light', dark: 'dark' } } }
  const light = mapArcImportPresentation(source(theme)), dark = mapArcImportPresentation(source(theme), { appearance: 'dark' })
  assert.equal(light.look!.colors[0]!.hex, '#FFFFFF')
  assert.equal(dark.look!.colors[0]!.hex, '#000000')
  assert.equal(dark.look!.appearance, 'inherit')
  assert.ok(codes(light).includes('arc_appearance_variants_unsupported'))
  assert.ok(codes(dark).includes('arc_appearance_variants_unsupported'))
})

test('Arc Space mapping: forced appearance overrides current theme and uses the matching palette', () => {
  const theme = { background: { appearanceBased: { light: basic(rgb(1, 1, 1)), dark: basic(rgb(0, 0, 0)) } }, windowAppearance: { single: { _0: 'dark' } } }
  const mapped = mapArcImportPresentation(source(theme), { appearance: 'light' })
  assert.equal(mapped.look!.colors[0]!.hex, '#000000')
  assert.equal(mapped.look!.appearance, 'dark')
  assert.ok(!codes(mapped).includes('arc_appearance_variants_unsupported'))
})

test('Arc Space mapping: alpha, extended RGB, noise, texture and intensity losses are explicit', () => {
  const mapped = mapArcImportPresentation(source(single(background('blendedSingleColor', { color: rgb(1.0721, 0.4103, -0.0207, 0.5), modifiers: { intensityFactor: 0.4, noiseFactor: 2, overlay: 'sand' } }))))
  assert.equal(mapped.look!.colors[0]!.hex, '#FF6900')
  assert.equal(mapped.look!.grain, 1)
  for (const code of ['arc_color_range_approximated', 'arc_theme_grain_clamped', 'arc_theme_texture_unsupported', 'arc_theme_intensity_unsupported', 'arc_theme_rendering_approximated']) assert.ok(codes(mapped).includes(code))
})

test('Arc Space mapping: palette fallback has no invented source appearance and caps supported colors', () => {
  const mapped = mapArcImportPresentation(source({ foreign: {} }, { colors: ['#123456', '#abcdef', '#112233', '#445566'], color: '#FFFFFF' }))
  assert.deepEqual(mapped.look!.colors.map(c => c.hex), ['#123456', '#ABCDEF', '#112233'])
  assert.equal(mapped.look!.appearance, 'inherit')
  assert.ok(codes(mapped).includes('arc_theme_mapping_unsupported'))
  assert.ok(codes(mapped).includes('arc_palette_truncated'))
})

test('Arc Space mapping: supported symbolic icon retained and symbol availability caveat reported', () => {
  const mapped = mapArcImportPresentation(source(undefined, { icon: 'globe.americas.fill' }))
  assert.equal(mapped.icon, 'symbol:globe.americas.fill')
  assert.ok(codes(mapped).includes('arc_symbol_unverified'))
  assert.equal(mapped.look, undefined)
})

test('Arc Space mapping: invalid emoji falls back to symbol, valid emoji takes precedence', () => {
  const invalid = mapArcImportPresentation(source(undefined, { emoji: 'multiple words', icon: 'globe' }))
  assert.equal(invalid.icon, 'symbol:globe')
  assert.ok(codes(invalid).includes('arc_unsupported_icon'))
  const valid = mapArcImportPresentation(source(undefined, { emoji: '🧪', icon: 'globe' }))
  assert.equal(valid.icon, '🧪')
  assert.deepEqual(valid.warnings, [])
})

test('Arc Space mapping: foreign payloads, malformed themes, invalid colors/icons explicitly report unsupported', () => {
  for (const input of [null, {}, [], { format: 'unknown' }]) assert.ok(codes(mapArcImportPresentation(input)).includes('arc_unsupported_presentation'))
  const mapped = mapArcImportPresentation(source({ background: {} }, { icon: 'INVALID ICON', color: '#oops' }))
  assert.equal(mapped.look, undefined)
  assert.equal(mapped.icon, undefined)
  for (const code of ['arc_theme_mapping_unsupported', 'arc_unsupported_icon', 'arc_invalid_palette']) assert.ok(codes(mapped).includes(code))
})

test('Arc Space mapping: an empty known presentation leaves destination defaults intact', () => {
  assert.deepEqual(mapArcImportPresentation(source()), { warnings: [] })
})
