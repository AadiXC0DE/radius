import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWTAB_URL } from '../../src/shared/internal-pages/urls.ts'

test('default browser tab URL opens the Inspector newtab page', () => {
  assert.equal(NEWTAB_URL, 'browser-shell://newtab/')
})
