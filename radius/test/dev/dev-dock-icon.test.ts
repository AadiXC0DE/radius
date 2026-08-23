import assert from 'node:assert/strict'
import test from 'node:test'

import { createDevelopmentDockIconPath } from '../../src/main/lib/dev-dock-icon.ts'

test('dev Dock icon uses the same production artwork as packaged Radius', () => {
  assert.equal(
    createDevelopmentDockIconPath('/Applications/Radius'),
    '/Applications/Radius/resources/build/icons/radius-prod.png',
  )
})
