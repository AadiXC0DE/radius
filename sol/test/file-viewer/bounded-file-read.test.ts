import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import {
  FileReadLimitExceededError,
  readFileInBoundedChunks,
} from '../../src/main/lib/files/bounded-file-read.ts'

test('bounded file reads return binary chunks without base64 expansion', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sol-bounded-file-read-'))
  try {
    const filePath = join(directory, 'sample.bin')
    await writeFile(filePath, Buffer.from('abcdefghij'))

    const result = await readFileInBoundedChunks(filePath, 10, 4)

    assert.equal(result.byteLength, 10)
    assert.deepEqual(result.chunks.map(chunk => chunk.byteLength), [4, 4, 2])
    assert.equal(Buffer.concat(result.chunks.map(chunk => Buffer.from(chunk))).toString(), 'abcdefghij')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('bounded file reads reject before retaining bytes beyond the limit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sol-bounded-file-read-'))
  try {
    const filePath = join(directory, 'oversized.bin')
    await writeFile(filePath, Buffer.alloc(11, 1))

    await assert.rejects(
      readFileInBoundedChunks(filePath, 10, 4),
      (error: unknown) => error instanceof FileReadLimitExceededError && error.maxBytes === 10,
    )
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
