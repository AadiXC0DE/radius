import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'

import { resolveElectronSourcePath } from '../helpers/electron-source.ts'

test('Electron source fixtures honor an explicitly selected lane', () => {
  assert.equal(
    resolveElectronSourcePath('electron/spec/fixtures/extensions', '/tmp/review-lane/src'),
    '/tmp/review-lane/src/electron/spec/fixtures/extensions',
  )
  assert.equal(
    resolveElectronSourcePath('content/public/browser/web_contents.h', '/tmp/review-lane/src'),
    '/tmp/review-lane/src/content/public/browser/web_contents.h',
  )
})

test('Electron source lookup without a lane preserves the repo-local default', () => {
  assert.equal(
    resolveElectronSourcePath('electron/BUILD.gn', ''),
    resolve(import.meta.dirname, '../../../electron-dev/src/electron/BUILD.gn'),
  )
})
