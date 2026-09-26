import assert from 'node:assert/strict'
import test from 'node:test'

import {
  focusContentViewGuest,
  focusContentViewGuestForTab,
  resolveActiveGuestFocusMode,
  shouldFocusActiveGuest,
  shouldFocusCloseSuccessor,
} from '../../src/renderer/features/tabs/lib/active-guest-focus.ts'

test('active close transfers only a removed input owner to its committed successor', () => {
  const close = { closedTabIds: [1], previousActiveTabId: 1, nextActiveTabId: 2 }
  for (const target of ['page', 'chat-composer', 'browser-chrome'] as const) {
    assert.equal(shouldFocusCloseSuccessor({ ...close, focusIntent: { requestId: 1, targetTabId: 1, target } }), true)
  }
  assert.equal(shouldFocusCloseSuccessor({ ...close, focusIntent: null }), true)
  for (const target of ['address-bar', 'sidechat'] as const) {
    assert.equal(shouldFocusCloseSuccessor({ ...close, focusIntent: { requestId: 2, targetTabId: 1, target } }), false)
  }
  const focusIntent = { requestId: 3, targetTabId: 2, target: 'page' as const }
  assert.equal(shouldFocusCloseSuccessor({ ...close, focusIntent }), false)
  assert.equal(shouldFocusCloseSuccessor({ ...close, previousActiveTabId: 2, focusIntent: null }), false)
  assert.equal(shouldFocusCloseSuccessor({ ...close, nextActiveTabId: null, focusIntent: null }), false)
  assert.equal(shouldFocusCloseSuccessor({ ...close, nextActiveTabId: 1, focusIntent: null }), false)
})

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

test('tab-targeted guest focus prefers the holder-backed WebContents and does not require DOM', () => {
  let nativeFocusCount = 0
  let elementFocusCount = 0
  const webContents = {
    id: 7,
    isDestroyed: false,
    focusContentViewGuest: () => {
      nativeFocusCount += 1
      return true
    },
  }
  const element = {
    focusGuest: () => {
      elementFocusCount += 1
      return true
    },
    getBoundWebContentsId: () => 7,
  }

  assert.equal(focusContentViewGuestForTab(null, 7, 7, webContents), true)
  assert.equal(focusContentViewGuestForTab(element, 7, 7, webContents), true)
  assert.equal(focusContentViewGuestForTab(element, 6, 7, webContents), false)
  assert.equal(nativeFocusCount, 2)
  assert.equal(elementFocusCount, 0)
})
