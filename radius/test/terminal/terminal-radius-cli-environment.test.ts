import assert from 'node:assert/strict'
import { delimiter } from 'node:path'
import test from 'node:test'

import { prependExecutableDirectory } from '../../src/main/features/cli/radius-cli-path-utils.ts'

test('bundled Radius CLI directory is first on PATH without duplicates', () => {
  const directory = '/Applications/Radius.app/Contents/Resources/cli'
  assert.equal(
    prependExecutableDirectory(directory, ['/usr/bin', directory, '/bin'].join(delimiter)),
    [directory, '/usr/bin', '/bin'].join(delimiter),
  )
})
