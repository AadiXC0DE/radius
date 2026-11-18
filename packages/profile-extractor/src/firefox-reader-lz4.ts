// Firefox format handling informed by Ardia (Copyright 2026 Mantra Patel),
// Apache-2.0, commit 7680d16979b3df05ea568933516e5fe4bfdcd540.
// Radius adaptation: bounded, strict raw LZ4 decoder; no engine/Helium code.

export const FIREFOX_MAX_SESSION_BYTES = 64 * 1024 * 1024

/** Decode Mozilla's 8-byte magic, uint32 LE size, and raw LZ4 block. */
export function decodeFirefoxMozLz4(input: Uint8Array, maxBytes = FIREFOX_MAX_SESSION_BYTES): Buffer {
  const source = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const invalid = (): never => { throw new Error('Malformed or oversized Firefox mozlz4 session') }
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > FIREFOX_MAX_SESSION_BYTES) invalid()
  if (source.length < 13 || source.length > maxBytes + Math.ceil(maxBytes / 255) + 32 ||
      source.subarray(0, 8).toString('hex') !== '6d6f7a4c7a343000') invalid()
  const size = source.readUInt32LE(8)
  if (size === 0 || size > maxBytes) invalid()
  const output = Buffer.alloc(size)
  let read = 12
  let written = 0
  const length = (initial: number): number => {
    let result = initial
    if (initial === 15) {
      let extension: number
      do {
        if (read >= source.length) invalid()
        extension = source[read++]!
        result += extension
        if (result > size) invalid()
      } while (extension === 255)
    }
    return result
  }
  while (read < source.length) {
    const token = source[read++]!
    const literals = length(token >>> 4)
    if (read + literals > source.length || written + literals > size) invalid()
    source.copy(output, written, read, read + literals)
    read += literals
    written += literals
    if (read === source.length) {
      if (written !== size) invalid()
      return output
    }
    if (read + 2 > source.length || written === size) invalid()
    const offset = source.readUInt16LE(read)
    read += 2
    if (offset === 0 || offset > written) invalid()
    const match = length(token & 15) + 4
    if (written + match > size) invalid()
    // Overlapping matches are intentional in LZ4 (Buffer.copy is not equivalent).
    for (let i = 0; i < match; i++) output[written + i] = output[written + i - offset]!
    written += match
  }
  return invalid()
}
