import test from 'node:test'
import assert from 'node:assert/strict'

import {
  pickExtractor,
} from '../../../src/main/lib/content-fetch/content-fetch-controller.ts'
import {
  getTabContextFlag,
  resetTabContextFlags,
  setTabContextFlag,
} from '../../../src/main/lib/content-fetch/feature-flags.ts'
import '../../../src/main/lib/content-fetch/extractors/index.ts'

test('feature-flag defaults: phase 2 site extractors on, phase 3+ integrations off', () => {
  resetTabContextFlags()
  assert.equal(getTabContextFlag('tab-context-generic'), true)
  assert.equal(getTabContextFlag('tab-context-github'), true)
  assert.equal(getTabContextFlag('tab-context-notion'), true)
  assert.equal(getTabContextFlag('tab-context-google-docs'), false)
  assert.equal(getTabContextFlag('tab-context-canvas'), false)
})

test('flipping a site flag off causes pickExtractor to fall through to generic', () => {
  resetTabContextFlags()
  assert.equal(pickExtractor('https://github.com/foo/bar/issues/1')?.name, 'github')
  setTabContextFlag('tab-context-github', false)
  assert.equal(pickExtractor('https://github.com/foo/bar/issues/1')?.name, 'generic')
  resetTabContextFlags()
})

test('allowed_fetch_web_content_url_patterns ships a conservative default list', () => {
  resetTabContextFlags()
  const patterns = getTabContextFlag('allowed_fetch_web_content_url_patterns')
  assert.ok(Array.isArray(patterns))
  assert.ok(patterns.length > 0)
  assert.ok(patterns.some((p) => p.includes('wikipedia')))
})
