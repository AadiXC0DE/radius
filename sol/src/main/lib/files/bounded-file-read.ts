import { open } from 'node:fs/promises'

const DEFAULT_CHUNK_BYTES = 64 * 1024

export class FileReadLimitExceededError extends Error {
  constructor(readonly maxBytes: number) {
    super(`File exceeds the ${maxBytes}-byte read limit.`)
    this.name = 'FileReadLimitExceededError'
  }
}

export interface BoundedFileReadResult {
  chunks: Uint8Array[]
  byteLength: number
  mtimeMs: number | null
}

export async function readFileInBoundedChunks(
  filePath: string,
  maxBytes: number,
  chunkBytes = DEFAULT_CHUNK_BYTES,
): Promise<BoundedFileReadResult> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError('maxBytes must be a non-negative safe integer.')
  }
  if (!Number.isSafeInteger(chunkBytes) || chunkBytes < 1) {
    throw new RangeError('chunkBytes must be a positive safe integer.')
  }

  const handle = await open(filePath, 'r')
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) throw new Error('Path is not a regular file.')
    if (stats.size > maxBytes) throw new FileReadLimitExceededError(maxBytes)

    const chunks: Uint8Array[] = []
    let byteLength = 0

    // Read at most maxBytes + 1. The extra byte detects a file that grows or
    // is replaced after fstat without ever allocating its unbounded contents.
    while (byteLength <= maxBytes) {
      const remainingProbeBytes = maxBytes + 1 - byteLength
      const buffer = Buffer.allocUnsafe(Math.min(chunkBytes, remainingProbeBytes))
      const { bytesRead } = await handle.read(buffer, 0, buffer.byteLength, byteLength)
      if (bytesRead === 0) break
      chunks.push(buffer.subarray(0, bytesRead))
      byteLength += bytesRead
    }

    if (byteLength > maxBytes) throw new FileReadLimitExceededError(maxBytes)
    return {
      chunks,
      byteLength,
      mtimeMs: Number.isFinite(stats.mtimeMs) ? stats.mtimeMs : null,
    }
  } finally {
    await handle.close()
  }
}
