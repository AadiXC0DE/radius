import assert from 'node:assert/strict'
import test from 'node:test'
import { pagePopupTitleForUrl } from '../../src/shared/tabs/page-popup.ts'

test('popup fallback titles identify the host without guessing the page purpose', () => {
  assert.equal(pagePopupTitleForUrl('https://workspace.slack.com/login?ticket=test'), 'workspace.slack.com')
  assert.equal(pagePopupTitleForUrl('https://example.test/reports'), 'example.test')
  assert.equal(pagePopupTitleForUrl('about:blank'), 'New window')
  assert.equal(pagePopupTitleForUrl('not a url'), 'New window')
})
