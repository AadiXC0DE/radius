import test from 'node:test'
import assert from 'node:assert/strict'

import { pickCurrentBrowserTab } from '../../src/main/features/browser-harness/operations/current-browser-tab.ts'

const fortiguard = { tabId: '38', browserTabId: '39', url: 'https://fortiguard.com/', current: true, visible: false }
const sentry = { tabId: '49', browserTabId: '54', url: 'https://sentry.io/issues/1/', current: false, visible: true }
const other = { tabId: '60', browserTabId: '61', url: 'https://example.com/', current: false, visible: true }

test('keeps the active tab when it is visible', () => {
  const visibleActive = { ...fortiguard, current: true, visible: true }
  assert.equal(pickCurrentBrowserTab([visibleActive, sentry], 49), visibleActive)
})

test('prefers the focused visible tab when the active tab is off-view', () => {
  // Renderer-active tab (FortiGuard) is a background tab from another view;
  // the side chat is attached to the visible Sentry page, which is focused.
  const picked = pickCurrentBrowserTab([fortiguard, sentry, other], 49)
  assert.equal(picked, sentry)
})

test('falls back to any visible tab when no focused id matches', () => {
  const picked = pickCurrentBrowserTab([fortiguard, sentry], null)
  assert.equal(picked, sentry)
})

test('matches the focused id against browserTabId as well as tabId', () => {
  const picked = pickCurrentBrowserTab([fortiguard, sentry], 54)
  assert.equal(picked, sentry)
})

test('keeps the off-view active tab when nothing is visible', () => {
  const picked = pickCurrentBrowserTab([fortiguard], 49)
  assert.equal(picked, fortiguard)
})

test('returns null when there are no tabs', () => {
  assert.equal(pickCurrentBrowserTab([], 1), null)
})
