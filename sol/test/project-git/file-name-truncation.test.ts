import test from 'node:test'
import assert from 'node:assert/strict'

import { splitFileNameForExtensionTruncation } from '../../src/renderer/features/project-git/diff/lib/project-git-file-name'

test('file tree truncation keeps the trailing file extension separable without duplicating the dot', () => {
  assert.deepEqual(
    splitFileNameForExtensionTruncation('ChatScrollableTranscript.tsx'),
    { stem: 'ChatScrollableTranscript.', extension: 'tsx' },
  )
  assert.deepEqual(
    splitFileNameForExtensionTruncation('upload-sentry-debug-files.js'),
    { stem: 'upload-sentry-debug-files.', extension: 'js' },
  )
  assert.deepEqual(
    splitFileNameForExtensionTruncation('archive.tar.gz'),
    { stem: 'archive.tar.', extension: 'gz' },
  )
})

test('file tree truncation leaves names without a trailing extension unchanged', () => {
  assert.equal(splitFileNameForExtensionTruncation('README'), null)
  assert.equal(splitFileNameForExtensionTruncation('Makefile'), null)
  assert.equal(splitFileNameForExtensionTruncation('.gitignore'), null)
  assert.equal(splitFileNameForExtensionTruncation('filename.'), null)
})
