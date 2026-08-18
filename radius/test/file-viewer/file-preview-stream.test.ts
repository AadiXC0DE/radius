import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  createBrowserShellFilePreviewUrl,
  handleBrowserShellFilePreviewRequest,
} from '../../src/main/lib/files/file-preview-stream.ts'

test('file preview streams bytes without embedding them in the response contract', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-file-preview-stream-'))
  try {
    const filePath = join(directory, 'sample.bin')
    await writeFile(filePath, Buffer.from('abcdefghij'))
    const previewUrl = createBrowserShellFilePreviewUrl({
      filePath,
      mimeType: 'application/octet-stream',
      maxBytes: 10,
    })

    const response = await handleBrowserShellFilePreviewRequest(new Request(previewUrl))

    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/octet-stream')
    assert.equal(Buffer.from(await response.arrayBuffer()).toString(), 'abcdefghij')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('file preview supports bounded byte ranges for video seeking', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-file-preview-stream-'))
  try {
    const filePath = join(directory, 'sample.bin')
    await writeFile(filePath, Buffer.from('abcdefghij'))
    const previewUrl = createBrowserShellFilePreviewUrl({
      filePath,
      mimeType: 'video/mp4',
      maxBytes: 10,
    })

    const response = await handleBrowserShellFilePreviewRequest(new Request(previewUrl, {
      headers: { range: 'bytes=2-5' },
    }))

    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), 'bytes 2-5/10')
    assert.equal(Buffer.from(await response.arrayBuffer()).toString(), 'cdef')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('file preview rechecks the limit on the opened file before streaming', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'radius-file-preview-stream-'))
  try {
    const filePath = join(directory, 'sample.bin')
    await writeFile(filePath, Buffer.alloc(10, 1))
    const previewUrl = createBrowserShellFilePreviewUrl({
      filePath,
      mimeType: 'application/octet-stream',
      maxBytes: 10,
    })
    await writeFile(filePath, Buffer.alloc(11, 1))

    const response = await handleBrowserShellFilePreviewRequest(new Request(previewUrl))

    assert.equal(response.status, 413)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
