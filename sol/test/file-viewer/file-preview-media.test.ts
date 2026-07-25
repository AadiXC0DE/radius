import assert from 'node:assert/strict'
import test from 'node:test'

import { getBrowserShellFilePreviewMedia } from '../../src/shared/files/contracts.ts'

test('file preview recognizes supported image formats case-insensitively', () => {
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/screenshot.PNG'), {
    kind: 'image',
    mimeType: 'image/png',
  })
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/photo.JPEG'), {
    kind: 'image',
    mimeType: 'image/jpeg',
  })
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/animation.webp'), {
    kind: 'image',
    mimeType: 'image/webp',
  })
})

test('file preview recognizes MP4, M4V, and common browser video formats', () => {
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/movie.mp4'), {
    kind: 'video',
    mimeType: 'video/mp4',
  })
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/movie.m4v'), {
    kind: 'video',
    mimeType: 'video/mp4',
  })
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/movie.webm'), {
    kind: 'video',
    mimeType: 'video/webm',
  })
})

test('file preview recognizes PDF documents', () => {
  assert.deepEqual(getBrowserShellFilePreviewMedia('/tmp/document.PDF'), {
    kind: 'pdf',
    mimeType: 'application/pdf',
  })
})

test('file preview leaves text and unknown binary formats on the text probe path', () => {
  assert.equal(getBrowserShellFilePreviewMedia('/tmp/README.md'), null)
  assert.equal(getBrowserShellFilePreviewMedia('/tmp/archive.zip'), null)
  assert.equal(getBrowserShellFilePreviewMedia('/tmp/no-extension'), null)
})
