import assert from 'node:assert/strict'
import test from 'node:test'

import { NEWTAB_URL, resolveInternalPageAlias } from '../../src/shared/internal-pages/urls.ts'

test('default browser tab URL opens the Inspector newtab page', () => {
  assert.equal(NEWTAB_URL, 'browser-shell://chat/')
})

test('newtab aliases resolve to the empty chat page', () => {
  assert.equal(resolveInternalPageAlias('chrome://newtab'), 'browser-shell://chat/')
  assert.equal(resolveInternalPageAlias('chrome://new-tab-page/'), 'browser-shell://chat/')
  assert.equal(resolveInternalPageAlias('browser-shell://newtab/?projectAttached=1#ready'), 'browser-shell://chat/?projectAttached=1#ready')
})
