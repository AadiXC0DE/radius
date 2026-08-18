import test from 'node:test'
import assert from 'node:assert/strict'

import { toElectronAccelerator } from '../../src/main/features/browser-extensions/extension-command-accelerator.ts'

test('translates Chrome punctuation tokens Electron rejects', () => {
  // The exact string from the reported main-process crash.
  assert.equal(toElectronAccelerator('Alt+Period'), 'Alt+.')
  assert.equal(toElectronAccelerator('Ctrl+Shift+Comma'), 'Ctrl+Shift+,')
})

test('translates divergent modifier and media tokens', () => {
  assert.equal(toElectronAccelerator('MacCtrl+Period'), 'Control+.')
  assert.equal(toElectronAccelerator('Search+Comma'), 'Super+,')
  assert.equal(toElectronAccelerator('MediaPrevTrack'), 'MediaPreviousTrack')
})

test('passes through tokens already valid in Electron', () => {
  assert.equal(toElectronAccelerator('Ctrl+Shift+K'), 'Ctrl+Shift+K')
  assert.equal(toElectronAccelerator('Command+Alt+Up'), 'Command+Alt+Up')
  assert.equal(toElectronAccelerator('Alt+.'), 'Alt+.')
  assert.equal(toElectronAccelerator(''), '')
})

test('only remaps whole tokens, not substrings', () => {
  // "PageUp" contains no standalone Comma/Period token; must survive intact.
  assert.equal(toElectronAccelerator('Ctrl+PageUp'), 'Ctrl+PageUp')
})
