import { inflateRawSync } from 'node:zlib'

type ZIPEntry = {
  name: string
  start: number
  compressed: number
  size: number
  method: number
  crc: number
}
/** Validate directory and local headers without inflating or reading exported secrets. */
function directory(zip: Buffer, limit: number): ZIPEntry[] {
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 65557); i--) {
    if (
      zip.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + zip.readUInt16LE(i + 20) === zip.length
    ) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('Choose a complete ZIP export.')
  const count = zip.readUInt16LE(end + 10)
  const centralOffset = zip.readUInt32LE(end + 16)
  const centralSize = zip.readUInt32LE(end + 12)
  if (
    count > 10000 ||
    zip.readUInt16LE(end + 8) !== count ||
    zip.readUInt16LE(end + 4) ||
    zip.readUInt16LE(end + 6) ||
    centralOffset + centralSize !== end
  )
    throw new Error('Unsupported ZIP export.')
  let cursor = centralOffset,
    total = 0
  const entries: ZIPEntry[] = []
  const namesSeen = new Set<string>()
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || zip.readUInt32LE(cursor) !== 0x02014b50)
      throw new Error('Invalid ZIP directory.')
    const flags = zip.readUInt16LE(cursor + 8),
      method = zip.readUInt16LE(cursor + 10)
    const compressed = zip.readUInt32LE(cursor + 20),
      size = zip.readUInt32LE(cursor + 24)
    const names = zip.readUInt16LE(cursor + 28),
      extra = zip.readUInt16LE(cursor + 30),
      comment = zip.readUInt16LE(cursor + 32)
    const mode = zip.readUInt32LE(cursor + 38) >>> 16,
      local = zip.readUInt32LE(cursor + 42)
    if (
      cursor + 46 + names + extra + comment > end ||
      zip.readUInt16LE(cursor + 34)
    )
      throw new Error('Invalid ZIP directory.')
    const name = zip.subarray(cursor + 46, cursor + 46 + names).toString('utf8')
    if (
      !name ||
      /[\\\0:]/.test(name) ||
      name.startsWith('/') ||
      name.split('/').some((part) => part === '..' || part === '.') ||
      (mode & 0xf000) === 0xa000 ||
      flags & 1 ||
      ![0, 8].includes(method)
    )
      throw new Error('The ZIP contains unsupported entries.')
    if (namesSeen.has(name))
      throw new Error('The ZIP contains duplicate paths.')
    namesSeen.add(name)
    if (
      total + size > limit ||
      size === 0xffffffff ||
      local + 30 > centralOffset ||
      zip.readUInt32LE(local) !== 0x04034b50
    )
      throw new Error('The ZIP is too large or incomplete.')
    const localNames = zip.readUInt16LE(local + 26)
    const start = local + 30 + localNames + zip.readUInt16LE(local + 28)
    if (
      start + compressed > centralOffset ||
      zip.readUInt16LE(local + 8) !== method ||
      zip.readUInt16LE(local + 6) !== flags ||
      !zip
        .subarray(local + 30, local + 30 + localNames)
        .equals(zip.subarray(cursor + 46, cursor + 46 + names))
    )
      throw new Error('Invalid ZIP entry bounds.')
    total += size
    entries.push({
      name,
      start,
      compressed,
      size,
      method,
      crc: zip.readUInt32LE(cursor + 16),
    })
    cursor += 46 + names + extra + comment
  }
  if (cursor !== end) throw new Error('Invalid ZIP directory size.')
  return entries
}
export function listImportZIP(zip: Buffer): string[] {
  return directory(zip, 256 * 1024 * 1024).map((entry) => entry.name)
}
/** Bounded ZIP reader. Archive paths are never used as filesystem paths here. */
export function readImportZIP(
  zip: Buffer,
  limit = 256 * 1024 * 1024,
): Map<string, Buffer> {
  const entries = new Map<string, Buffer>()
  try {
    for (const entry of directory(zip, limit)) {
      const data = zip.subarray(entry.start, entry.start + entry.compressed)
      const clear =
        entry.method === 0
          ? Buffer.from(data)
          : inflateRawSync(data, { maxOutputLength: Math.max(1, entry.size) })
      if (clear.length !== entry.size || crc32(clear) !== entry.crc) {
        clear.fill(0)
        throw new Error('The ZIP contains damaged files.')
      }
      if (!entry.name.endsWith('/')) entries.set(entry.name, clear)
    }
    return entries
  } catch (error) {
    for (const value of entries.values()) value.fill(0)
    throw error
  }
}
function crc32(bytes: Buffer): number {
  let value = 0xffffffff
  for (const byte of bytes) {
    value ^= byte
    for (let bit = 0; bit < 8; bit++)
      value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  }
  return (value ^ 0xffffffff) >>> 0
}
