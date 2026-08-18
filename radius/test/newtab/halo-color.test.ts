import test from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_HALO_HEX, hexToRgbTriplet } from '../../src/renderer/internal-pages/newtab/helpers/halo-color.ts'

test('hexToRgbTriplet expands a 3-digit hex', () => {
  assert.equal(hexToRgbTriplet('#abc'), `${0xaa}, ${0xbb}, ${0xcc}`)
  assert.equal(hexToRgbTriplet('abc'), `${0xaa}, ${0xbb}, ${0xcc}`)
})

test('hexToRgbTriplet parses a 6-digit hex (with or without leading hash)', () => {
  assert.equal(hexToRgbTriplet('#FFBFD3'), '255, 191, 211')
  assert.equal(hexToRgbTriplet('FFBFD3'), '255, 191, 211')
})

test('hexToRgbTriplet is case-insensitive', () => {
  assert.equal(hexToRgbTriplet('#ffbfd3'), hexToRgbTriplet('#FFBFD3'))
})

test('hexToRgbTriplet falls back to the default triplet for malformed input', () => {
  const fallback = hexToRgbTriplet(DEFAULT_HALO_HEX)
  assert.equal(hexToRgbTriplet('not-a-hex'), fallback)
  assert.equal(hexToRgbTriplet('#12'), fallback)
  assert.equal(hexToRgbTriplet('#12345'), fallback)
  assert.equal(hexToRgbTriplet(''), fallback)
})

test('hexToRgbTriplet trims surrounding whitespace before parsing', () => {
  assert.equal(hexToRgbTriplet('   #FFBFD3   '), '255, 191, 211')
})
