import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isPagePopupCompletionUrl,
  pagePopupCompletionTargetForUrl,
  pagePopupTitleForUrl,
  shouldOpenNavigationAsPagePopup,
} from '../../src/shared/tabs/page-popup.ts'

test('popup disposition always routes to a standalone page popup', () => {
  assert.equal(
    shouldOpenNavigationAsPagePopup('https://example.test/anything', 'popup'),
    true,
  )
})

test('auth-like sign-in targets route to standalone page popups', () => {
  const urls = [
    'https://accounts.google.com/o/oauth2/v2/auth?client_id=abc&redirect_uri=https%3A%2F%2Fapp.test',
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?client_id=abc',
    'https://linear.app/login',
    'https://linear.app/oauth/authorize?client_id=abc',
    'https://workspace.slack.com/signin',
    'https://example.okta.com/oauth2/v1/authorize?client_id=abc',
  ]

  for (const url of urls) {
    assert.equal(shouldOpenNavigationAsPagePopup(url, 'foreground-tab'), true, url)
  }
})

test('ordinary target-blank links keep opening as tabs', () => {
  const urls = [
    'https://linear.app/docs',
    'https://github.com/features/actions',
    'https://example.test/blog?scope=read',
  ]

  for (const url of urls) {
    assert.equal(shouldOpenNavigationAsPagePopup(url, 'foreground-tab'), false, url)
  }
})

test('standalone auth popup windows get concise provider titles', () => {
  assert.equal(pagePopupTitleForUrl('https://linear.app/login'), 'Sign in to Linear')
  assert.equal(pagePopupTitleForUrl('https://workspace.slack.com/signin'), 'Sign in to Slack')
  assert.equal(pagePopupTitleForUrl('https://example.okta.com/oauth2/v1/authorize'), 'Sign in to Okta')
  assert.equal(
    pagePopupTitleForUrl('https://login.microsoftonline.com/common/oauth2/v2.0/authorize'),
    'Sign in to Microsoft',
  )
  assert.equal(pagePopupTitleForUrl('radius://settings'), 'Sign in')
  assert.equal(pagePopupTitleForUrl('not a url'), 'Sign in')
})

test('auth popup completion targets come from explicit redirect URLs', () => {
  assert.equal(
    pagePopupCompletionTargetForUrl(
      'https://linear.app/login?redirect_uri=http%3A%2F%2Flocalhost%3A8793%2Fcallback',
    ),
    'http://localhost:8793/callback',
  )
  assert.equal(
    pagePopupCompletionTargetForUrl(
      'https://idp.example.test/login?callback_url=%2Foauth%2Fdone',
    ),
    'https://idp.example.test/oauth/done',
  )
  assert.equal(pagePopupCompletionTargetForUrl('https://linear.app/login'), null)
})

test('auth popup completion accepts callback query additions but rejects other URLs', () => {
  const target = 'http://localhost:8793/callback?client=radius'
  assert.equal(
    isPagePopupCompletionUrl('http://localhost:8793/callback?client=radius&code=abc&state=123', target),
    true,
  )
  assert.equal(
    isPagePopupCompletionUrl('http://localhost:8793/callback/child?client=radius&code=abc', target),
    false,
  )
  assert.equal(
    isPagePopupCompletionUrl('https://localhost:8793/callback?client=radius&code=abc', target),
    false,
  )
})
