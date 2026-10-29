import assert from 'node:assert/strict'
import { test } from 'node:test'

import { presentNativeDownloadsPopover } from '../../src/main/features/downloads/native-downloads-presenter'

test('live downloads use the dev preview renderer without opening a second popover', () => {
  const calls: string[] = []
  const presenter = presentNativeDownloadsPopover({
    preview: () => { calls.push('preview'); return true },
    swift: () => { calls.push('swift'); return true },
  })
  assert.equal(presenter, 'preview')
  assert.deepEqual(calls, ['preview'])
})

test('an unavailable or failed preview presenter falls back to Swift', () => {
  assert.equal(presentNativeDownloadsPopover({ swift: () => true }), 'swift')
  const calls: string[] = []
  assert.equal(presentNativeDownloadsPopover({
    preview: () => { calls.push('preview'); return false },
    swift: () => { calls.push('swift'); return true },
  }), 'swift')
  assert.deepEqual(calls, ['preview', 'swift'])
})

test('explicit Swift opt-in remains available and can fall back to the preview renderer', () => {
  const calls: string[] = []
  assert.equal(presentNativeDownloadsPopover({
    preferSwift: true,
    swift: () => { calls.push('swift'); return false },
    preview: () => { calls.push('preview'); return true },
  }), 'preview')
  assert.deepEqual(calls, ['swift', 'preview'])
  assert.equal(presentNativeDownloadsPopover({
    preferSwift: true,
    swift: () => true,
    preview: () => { assert.fail('must not open two popovers') },
  }), 'swift')
})

test('disabled presenters are not invoked and total presentation failure is reported', () => {
  assert.equal(presentNativeDownloadsPopover({ preview: () => true }), 'preview')
  assert.equal(presentNativeDownloadsPopover({}), null)
  assert.equal(presentNativeDownloadsPopover({ preview: () => false, swift: () => false }), null)
})
