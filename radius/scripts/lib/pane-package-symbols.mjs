import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync, statSync } from 'node:fs'

// Compare mapped section contents, not the Mach-O header or __LINKEDIT: strip
// necessarily changes the symbol-table offsets and linker-generated signature.
// Read section data incrementally so a local Electron build need not fit in RAM.
export function machOSectionFingerprint(file) {
  const fd = openSync(file, 'r')
  try {
    const fileSize = fstatSync(fd).size
    const read = (offset, length) => {
      assert(Number.isSafeInteger(offset) && Number.isSafeInteger(length)
        && offset >= 0 && length >= 0 && offset + length <= fileSize, 'Invalid Mach-O range')
      const bytes = Buffer.alloc(length)
      assert.equal(readSync(fd, bytes, 0, length, offset), length, 'Truncated Mach-O data')
      return bytes
    }
    const header = read(0, 32)
    assert.equal(header.readUInt32LE(0), 0xfeedfacf, 'Expected a thin little-endian Mach-O 64 binary')
    const commandCount = header.readUInt32LE(16), commandBytes = header.readUInt32LE(20)
    assert(commandCount < 16384 && commandBytes < 1024 * 1024, 'Invalid Mach-O command table')
    const commands = read(32, commandBytes), sections = []
    const name = bytes => bytes.toString('utf8').replace(/\0.*$/s, '')
    const chunk = Buffer.alloc(1024 * 1024)
    let position = 0
    for (let i = 0; i < commandCount; i++) {
      assert(position + 8 <= commands.length, 'Truncated Mach-O command')
      const command = commands.readUInt32LE(position), size = commands.readUInt32LE(position + 4)
      assert(size >= 8 && position + size <= commands.length, 'Invalid Mach-O command size')
      if (command === 0x19) { // LC_SEGMENT_64
        assert(size >= 72, 'Truncated segment')
        const count = commands.readUInt32LE(position + 64)
        assert(72 + count * 80 <= size, 'Truncated section table')
        for (let j = 0; j < count; j++) {
          const section = commands.subarray(position + 72 + j * 80, position + 152 + j * 80)
          const type = section.readUInt32LE(64) & 0xff
          if ([1, 0xc, 0x12].includes(type)) continue // zero-fill sections have no file bytes
          const length = Number(section.readBigUInt64LE(40)), offset = section.readUInt32LE(48)
          assert(Number.isSafeInteger(length) && offset + length <= fileSize, 'Invalid Mach-O section range')
          const hash = createHash('sha256')
          for (let done = 0; done < length;) {
            const wanted = Math.min(chunk.length, length - done)
            assert.equal(readSync(fd, chunk, 0, wanted, offset + done), wanted)
            hash.update(chunk.subarray(0, wanted)); done += wanted
          }
          sections.push({ segment: name(section.subarray(16, 32)), name: name(section.subarray(0, 16)),
            size: length, sha256: hash.digest('hex') })
        }
      }
      position += size
    }
    assert.equal(position, commands.length, 'Mach-O command-table size mismatch')
    assert(sections.length > 0, 'No file-backed Mach-O sections')
    return sections
  } finally { closeSync(fd) }
}

export function stripLocalSymbolsPreservingRuntime(binary) {
  assert.equal(process.platform, 'darwin')
  const exports = () => execFileSync('xcrun', ['nm', '-gUj', binary],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim().split('\n').sort()
  const beforeBytes = statSync(binary).size
  const beforeSections = machOSectionFingerprint(binary), beforeExports = exports()
  execFileSync('xcrun', ['strip', '-x', binary], { stdio: 'pipe' })
  assert.deepEqual(machOSectionFingerprint(binary), beforeSections, 'Stripping changed runtime section contents')
  assert.deepEqual(exports(), beforeExports, 'Stripping changed exported symbols')
  // Bundle sealing belongs to the caller's signing stage. A linker-signed
  // executable inside an intentionally unsigned .framework is not a sealed
  // bundle, so codesign --verify on that path is not a valid stripping check.
  const afterBytes = statSync(binary).size
  assert(afterBytes <= beforeBytes, 'Stripping unexpectedly enlarged the binary')
  return { beforeBytes, afterBytes, removedBytes: beforeBytes - afterBytes,
    runtimeSectionsSHA256: createHash('sha256').update(JSON.stringify(beforeSections)).digest('hex'),
    exportCount: beforeExports.length, exportsSHA256: createHash('sha256').update(beforeExports.join('\n')).digest('hex') }
}
