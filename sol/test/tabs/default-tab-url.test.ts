import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DOWNLOADS_URL,
  EDITING_EVENTS_URL,
  NEWTAB_URL,
  resolveInternalPageAlias,
  toUserFacingInternalPageUrl,
} from '../../src/shared/internal-pages/urls.ts'

test('default browser tab URL opens the Inspector newtab page', () => {
  assert.equal(NEWTAB_URL, 'sol://chat/')
})

test('newtab aliases resolve to the empty chat page', () => {
  assert.equal(resolveInternalPageAlias('chrome://newtab'), 'sol://chat/')
  assert.equal(resolveInternalPageAlias('chrome://new-tab-page/'), 'sol://chat/')
  assert.equal(resolveInternalPageAlias('sol://newtab/?projectAttached=1#ready'), 'sol://chat/?projectAttached=1#ready')
  assert.equal(resolveInternalPageAlias('browser-shell://newtab/?projectAttached=1#ready'), 'sol://chat/?projectAttached=1#ready')
})

test('chrome webui routes display as sol aliases while loading chrome internals', () => {
  assert.equal(resolveInternalPageAlias('sol://settings'), 'chrome://settings')
  assert.equal(resolveInternalPageAlias('sol://settings/security'), 'chrome://settings/security')
  assert.equal(resolveInternalPageAlias('sol://password-manager'), 'chrome://password-manager')
  assert.equal(resolveInternalPageAlias('sol://password-manager/'), 'chrome://password-manager/')
  assert.equal(resolveInternalPageAlias('sol://password-manager/passwords'), 'chrome://password-manager/passwords')
  assert.equal(toUserFacingInternalPageUrl('chrome://settings/security'), 'sol://settings/security')
  assert.equal(toUserFacingInternalPageUrl('chrome://password-manager'), 'sol://password-manager')
  assert.equal(toUserFacingInternalPageUrl('chrome://password-manager/passwords'), 'sol://password-manager/passwords')
  assert.equal(toUserFacingInternalPageUrl('chrome://history/'), 'sol://history/')
})

test('sol-owned internal pages are canonical sol routes', () => {
  assert.equal(DOWNLOADS_URL, 'sol://downloads')
  assert.equal(EDITING_EVENTS_URL, 'sol://editing-events')
  assert.equal(resolveInternalPageAlias('chrome://downloads'), 'sol://downloads')
  assert.equal(resolveInternalPageAlias('browser-shell://downloads/index.html'), 'sol://downloads')
  assert.equal(resolveInternalPageAlias('sol://editing-events'), 'sol://editing-events')
  assert.equal(resolveInternalPageAlias('browser-shell://editing-events'), 'sol://editing-events')
  assert.equal(toUserFacingInternalPageUrl('browser-shell://chat/?id=abc'), 'sol://chat/?id=abc')
  assert.equal(toUserFacingInternalPageUrl('browser-shell://downloads/index.html'), 'sol://downloads')
  assert.equal(toUserFacingInternalPageUrl('browser-shell://editing-events'), 'sol://editing-events')
})
