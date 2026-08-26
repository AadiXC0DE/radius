import assert from 'node:assert/strict'
import test from 'node:test'

import {
  focusContentViewGuest,
  focusContentViewGuestForTab,
  resolveActiveGuestFocusMode,
  shouldFocusActiveGuest,
} from '../../src/renderer/features/tabs/lib/active-guest-focus.ts'

test('active guest focus policy allows active web pages', () => {
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 1,
    targetUrl: 'https://example.com/',
  }), true)
})

test('active guest focus policy skips inactive tabs and preserve requests', () => {
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 2,
    targetUrl: 'https://example.com/',
  }), false)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    focusMode: 'preserve',
    targetTabId: 1,
    targetUrl: 'https://example.com/',
  }), false)
})

test('active guest focus policy skips chat/newtab input surfaces but focuses terminal pages', () => {
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 1,
    targetUrl: 'radius://chat/',
  }), false)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 1,
    targetUrl: 'radius://chat/?id=chat-123',
  }), false)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 1,
    targetUrl: 'radius://newtab/',
  }), false)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    focusMode: 'chat-composer',
    targetTabId: 1,
    targetUrl: 'radius://chat/?id=chat-123',
  }), true)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    focusMode: 'chat-composer',
    targetTabId: 1,
    targetUrl: 'https://example.com/',
  }), false)
  assert.equal(shouldFocusActiveGuest({
    activeTabId: 1,
    targetTabId: 1,
    targetUrl: 'radius://terminal/?scopeId=s&conversationId=c&terminalInstanceId=t',
  }), true)
})

test('tab activation resolves chat pages to composite composer focus', () => {
  assert.equal(resolveActiveGuestFocusMode(undefined, 'radius://chat/'), 'chat-composer')
  assert.equal(
    resolveActiveGuestFocusMode(undefined, 'radius://chat/?projectAttached=1'),
    'chat-composer',
  )
  assert.equal(
    resolveActiveGuestFocusMode(undefined, 'radius://chat/?id=chat-123'),
    'chat-composer',
  )
  assert.equal(resolveActiveGuestFocusMode(undefined, 'https://example.com/'), 'page')
  assert.equal(resolveActiveGuestFocusMode('preserve', 'radius://chat/'), 'preserve')
})

test('active guest focus helper calls the native focus primitive when available', () => {
  let focusCount = 0
  const element = {
    focusGuest: () => {
      focusCount += 1
      return true
    },
  } as Pick<ContentViewElement, 'focusGuest'>

  assert.equal(focusContentViewGuest(null), false)
  assert.equal(focusContentViewGuest({}), false)
  assert.equal(focusContentViewGuest(element), true)
  assert.equal(focusCount, 1)
})

test('tab-targeted guest focus requires both active and native-bound tab identity', () => {
  let focusCount = 0
  const element = {
    focusGuest: () => {
      focusCount += 1
      return true
    },
    getBoundWebContentsId: () => 7,
  }

  assert.equal(focusContentViewGuestForTab(element, 6, 7), false)
  assert.equal(focusContentViewGuestForTab(element, 7, 8), false)
  assert.equal(focusContentViewGuestForTab(element, 7, 7), true)
  assert.equal(focusCount, 1)
})
