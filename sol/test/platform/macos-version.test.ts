import test from 'node:test'
import assert from 'node:assert/strict'

import {
  parseMacOSMajorVersion,
  usesExpandedMacOSTitlebarSpacing,
} from '../../src/shared/platform/macos-version.ts'

test('macOS titlebar spacing helper gates expanded spacing to macOS 26+', () => {
  assert.equal(parseMacOSMajorVersion('15.6.1'), 15)
  assert.equal(parseMacOSMajorVersion('26.0'), 26)
  assert.equal(parseMacOSMajorVersion(''), null)

  assert.equal(usesExpandedMacOSTitlebarSpacing(15), false)
  assert.equal(usesExpandedMacOSTitlebarSpacing(26), true)
  assert.equal(usesExpandedMacOSTitlebarSpacing(null), false)
})
