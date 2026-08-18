import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_BROWSER_SCHEMES,
  createDefaultBrowserStatus,
  createSetDefaultBrowserResponse,
  selectDefaultBrowserRegistrationSchemes,
} from '../../src/main/features/default-browser/default-browser-selection'

test('macOS default-browser registration selects one scheme per user prompt', () => {
  assert.deepEqual(
    selectDefaultBrowserRegistrationSchemes({ http: false, https: false }, 'darwin'),
    ['http'],
  )
  assert.deepEqual(
    selectDefaultBrowserRegistrationSchemes({ http: true, https: false }, 'darwin'),
    ['https'],
  )
  assert.equal(
    selectDefaultBrowserRegistrationSchemes({ http: true, https: true }, 'darwin').length,
    1,
  )
})

test('non-macOS default-browser registration keeps both web schemes', () => {
  assert.deepEqual(
    selectDefaultBrowserRegistrationSchemes({ http: false, https: false }, 'linux'),
    DEFAULT_BROWSER_SCHEMES,
  )
})

test('default-browser status still requires both web schemes', () => {
  assert.equal(createDefaultBrowserStatus({ http: true, https: true }).isDefault, true)
  assert.equal(createDefaultBrowserStatus({ http: true, https: false }).isDefault, false)
})

test('default-browser set response succeeds only when registration is complete', () => {
  assert.equal(
    createSetDefaultBrowserResponse({ isDefault: false, canPrompt: true }).success,
    false,
  )
  assert.equal(
    createSetDefaultBrowserResponse({ isDefault: true, canPrompt: true }).success,
    true,
  )
})
