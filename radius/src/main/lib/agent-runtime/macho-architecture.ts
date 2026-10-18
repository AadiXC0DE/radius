import { open, type FileHandle } from 'node:fs/promises'

const CPU_ARCHITECTURES = new Map([
  [0x01000007, 'x64'],
  [0x0100000c, 'arm64'],
])

async function readExactly(file: FileHandle, position: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length)
  let offset = 0
  while (offset < length) {
    const { bytesRead } = await file.read(buffer, offset, length - offset, position + offset)
    if (bytesRead === 0) throw new Error('Truncated Mach-O header.')
    offset += bytesRead
  }
  return buffer
}

function thinCpu(header: Buffer): number {
  const magic = header.readUInt32BE(0)
  if (magic === 0xcffaedfe || magic === 0xcefaedfe) return header.readUInt32LE(4)
  if (magic === 0xfeedfacf || magic === 0xfeedface) return header.readUInt32BE(4)
  throw new Error('Invalid Mach-O executable header.')
}

/** Read thin/fat Mach-O headers without invoking Xcode or its command-line tools. */
export async function readMachOArchitectures(executablePath: string): Promise<readonly string[]> {
  const file = await open(executablePath, 'r')
  try {
    const { size } = await file.stat()
    const header = await readExactly(file, 0, 8)
    const magic = header.readUInt32BE(0)
    const fat = [0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca].includes(magic)
    if (!fat) {
      const cpu = thinCpu(header)
      const headerSize = (magic === 0xfeedfacf || magic === 0xcffaedfe) ? 32 : 28
      if (size < headerSize) throw new Error('Truncated Mach-O header.')
      const architecture = CPU_ARCHITECTURES.get(cpu)
      return architecture ? [architecture] : []
    }

    const littleEndian = magic === 0xbebafeca || magic === 0xbfbafeca
    const fat64 = magic === 0xcafebabf || magic === 0xbfbafeca
    const uint32 = (buffer: Buffer, offset: number) => littleEndian
      ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset)
    const uint64 = (buffer: Buffer, offset: number) => littleEndian
      ? buffer.readBigUInt64LE(offset) : buffer.readBigUInt64BE(offset)
    const count = uint32(header, 4)
    // Real agent runtimes contain one or two slices. Bound reads of malformed files.
    if (count === 0 || count > 64) throw new Error('Invalid Mach-O architecture count.')
    const entrySize = fat64 ? 32 : 20
    const tableEnd = 8 + count * entrySize
    const table = await readExactly(file, 8, count * entrySize)
    const architectures = new Set<string>()
    for (let index = 0; index < count; index += 1) {
      const entry = index * entrySize
      const cpu = uint32(table, entry)
      const offset = fat64 ? uint64(table, entry + 8) : BigInt(uint32(table, entry + 8))
      const length = fat64 ? uint64(table, entry + 16) : BigInt(uint32(table, entry + 12))
      if (offset < BigInt(tableEnd) || length < 28n || offset + length > BigInt(size)) {
        throw new Error('Invalid Mach-O architecture bounds.')
      }
      const slice = await readExactly(file, Number(offset), 8)
      if (thinCpu(slice) !== cpu) throw new Error('Mach-O architecture does not match its slice.')
      const sliceMagic = slice.readUInt32BE(0)
      if ((sliceMagic === 0xfeedfacf || sliceMagic === 0xcffaedfe) && length < 32n) {
        throw new Error('Truncated Mach-O 64-bit header.')
      }
      const architecture = CPU_ARCHITECTURES.get(cpu)
      if (architecture) architectures.add(architecture)
    }
    return [...architectures]
  } finally {
    await file.close()
  }
}
