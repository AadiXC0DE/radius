import test from 'node:test'
import assert from 'node:assert/strict'

import {
  hostOrUrl,
  hostnameOrUrl,
  isInternalTabUrl,
} from '../../src/renderer/features/chat/input/browser-shell-url-labels.ts'

test('isInternalTabUrl flags the documented internal schemes', () => {
  assert.equal(isInternalTabUrl('radius://newtab/'), true)
  assert.equal(isInternalTabUrl('about:blank'), true)
  assert.equal(isInternalTabUrl('view-source:https://example.com'), true)
  assert.equal(isInternalTabUrl('chrome://flags'), true)
  assert.equal(isInternalTabUrl('devtools://devtools/'), true)
  assert.equal(isInternalTabUrl('data:text/html,foo'), true)
  assert.equal(isInternalTabUrl('file:///etc/hosts'), true)
})

test('isInternalTabUrl rejects retired product schemes', () => {
  assert.equal(isInternalTabUrl('browser-shell://newtab/'), false)
  assert.equal(isInternalTabUrl('chat://session/abc'), false)
  assert.equal(isInternalTabUrl('inspector://settings'), false)
})

test('isInternalTabUrl returns false for normal http/https URLs', () => {
  assert.equal(isInternalTabUrl('https://example.com'), false)
  assert.equal(isInternalTabUrl('http://example.com:8080/path?q=1'), false)
})

test('isInternalTabUrl treats nullish/empty/malformed URLs as internal', () => {
  assert.equal(isInternalTabUrl(undefined), true)
  assert.equal(isInternalTabUrl(null), true)
  assert.equal(isInternalTabUrl(''), true)
  assert.equal(isInternalTabUrl('not a url'), true)
})

test('hostnameOrUrl returns the hostname for valid URLs', () => {
  assert.equal(hostnameOrUrl('https://example.com/path'), 'example.com')
  assert.equal(hostnameOrUrl('http://sub.example.com:8080/'), 'sub.example.com')
})

test('hostnameOrUrl returns descriptive labels for Radius internal pages', () => {
  assert.equal(hostnameOrUrl('radius://chat/?id=chat%3Aabc'), 'Radius Chat conversation')
  assert.equal(
    hostnameOrUrl('radius://terminal/?projectLabel=inspector-monorepo&terminalInstanceId=default'),
    'Radius Terminal · inspector-monorepo',
  )
  assert.equal(
    hostnameOrUrl('radius://diffs/?projectLabel=inspector-monorepo_2&mode=unstaged'),
    'Radius Diffs · inspector-monorepo_2',
  )
})

test('hostnameOrUrl falls back to the original string on parse failure', () => {
  assert.equal(hostnameOrUrl('not a url'), 'not a url')
})

test('hostnameOrUrl returns undefined for nullish/empty input', () => {
  assert.equal(hostnameOrUrl(undefined), undefined)
  assert.equal(hostnameOrUrl(null), undefined)
  assert.equal(hostnameOrUrl(''), undefined)
})

test('hostOrUrl preserves the port (host = hostname:port)', () => {
  assert.equal(hostOrUrl('http://example.com:8080/x'), 'example.com:8080')
  assert.equal(hostOrUrl('https://example.com/x'), 'example.com')
})

test('hostOrUrl returns descriptive labels for Radius internal pages', () => {
  assert.equal(hostOrUrl('radius://chat/?id=chat%3Aabc'), 'Radius Chat conversation')
})

test('hostOrUrl falls back to the original string on parse failure', () => {
  assert.equal(hostOrUrl('not a url'), 'not a url')
})

test('hostOrUrl returns undefined for nullish/empty input', () => {
  assert.equal(hostOrUrl(undefined), undefined)
  assert.equal(hostOrUrl(null), undefined)
  assert.equal(hostOrUrl(''), undefined)
})
