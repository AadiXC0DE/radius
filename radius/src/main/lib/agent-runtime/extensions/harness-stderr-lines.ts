import type { Readable } from 'node:stream'

export const MAX_HARNESS_STDERR_LINE_BYTES = 64 * 1024

/** Decode complete lines only; never expose a prefix or suffix of an oversized line. */
export function readHarnessStderrLines(
  input: Readable,
  onLine: (line: string) => void,
  onOversizedLine: () => void,
): void {
  // A fixed buffer bounds retained data even if a worker never writes a delimiter.
  const buffer = Buffer.allocUnsafe(MAX_HARNESS_STDERR_LINE_BYTES)
  let length = 0
  let discarding = false
  let skipLineFeed = false

  const append = (chunk: Buffer, start: number, end: number) => {
    if (discarding) return
    const bytes = end - start
    if (length + bytes > buffer.length) {
      length = 0
      discarding = true
      onOversizedLine()
      return
    }
    chunk.copy(buffer, length, start, end)
    length += bytes
  }
  const finishLine = () => {
    if (!discarding) onLine(buffer.toString('utf8', 0, length))
    length = 0
    discarding = false
  }

  input.on('data', (chunk: Buffer) => {
    let start = 0
    for (let index = 0; index < chunk.length; index += 1) {
      const byte = chunk[index]
      if (skipLineFeed) {
        skipLineFeed = false
        if (byte === 10) {
          start = index + 1
          continue
        }
      }
      // Match readline's LF, CR, and CRLF behavior, including split CRLF pairs.
      if (byte === 10 || byte === 13) {
        append(chunk, start, index)
        finishLine()
        skipLineFeed = byte === 13
        start = index + 1
      }
    }
    append(chunk, start, chunk.length)
  })
  input.on('end', () => {
    if (length > 0 && !discarding) finishLine()
  })
}
