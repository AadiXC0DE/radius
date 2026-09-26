import test from 'node:test'
import assert from 'node:assert/strict'

import { resolveMarkdownImageSource } from '../../src/renderer/features/chat/components/markdown-image-source'
import type { BrowserShellReadTextFileResponse } from '../../src/shared/files/contracts'

test('markdown images resolve local files through the preview bridge', async () => {
  for (const source of ['/repo/image one.png', 'file:///repo/image%20one.png', './image%20one.png', 'image%20one.png', 'radius://files/?path=%2Frepo%2Fimage%20one.png']) {
    const paths: string[] = []
    const result = await resolveMarkdownImageSource(source, '/repo', async ({ path }) => {
      paths.push(path)
      return {
        success: true, previewKind: 'image', path, previewUrl: 'radius-file-preview://preview/image.png',
        mimeType: 'image/png', sizeBytes: 100, mtimeMs: null,
      }
    })
    assert.deepEqual(paths, ['/repo/image one.png'])
    assert.equal(result, 'radius-file-preview://preview/image.png')
  }
})

test('markdown images leave web, inline, and already-resolved sources untouched', async () => {
  for (const source of ['https://example.com/image.png', 'http://localhost/image.png', '//example.com/image.png', 'blob:https://example.com/id', 'data:image/png;base64,abc', 'radius-file-preview://id/image.png']) {
    assert.equal(await resolveMarkdownImageSource(source, '/repo', async () => {
      assert.fail('Non-file images must not read the filesystem')
    }), source)
  }
})

test('markdown images reject unsafe schemes, missing files, and non-image previews', async () => {
  for (const source of ['javascript:alert(1)', 'data:text/html,test', 'unknown:some-file']) {
    assert.equal(await resolveMarkdownImageSource(source, '/repo', async () => {
      assert.fail('Unsupported schemes must not read the filesystem')
    }), null)
  }
  assert.equal(await resolveMarkdownImageSource('./image.png', undefined), null)
  assert.equal(await resolveMarkdownImageSource('/repo/image.png', '/repo'), null)
  assert.equal(await resolveMarkdownImageSource('/repo/image.png', '/repo', async () => {
    throw new Error('Read failed')
  }), null)
  const responses: BrowserShellReadTextFileResponse[] = [
    { success: false, path: '/repo/image.png', error: 'Not found' },
    { success: true, path: '/repo/image.png', previewKind: 'text', content: 'text', sizeBytes: 4, readBytes: 4, truncated: false, mtimeMs: null },
    { success: true, path: '/repo/image.png', previewKind: 'video', previewUrl: 'radius-file-preview://video', mimeType: 'video/mp4', sizeBytes: 4, mtimeMs: null },
  ]
  for (const response of responses) {
    assert.equal(await resolveMarkdownImageSource('/repo/image.png', '/repo', async () => response), null)
  }
})
