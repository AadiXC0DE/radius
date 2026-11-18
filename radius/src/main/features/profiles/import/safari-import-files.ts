// Inspired by Ardia ZipArchive/SafariExport (Apache-2.0), Copyright 2026 Mantra Patel.
// Reference: 7680d16979b3df05ea568933516e5fe4bfdcd540. Reimplemented for Node:
// bounded in-memory extraction, CRC checks, and fail-closed path/symlink validation.
import { constants, closeSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { inspectSafariJsonType } from './safari-json-metadata'

export const SAFARI_FILE_LIMITS = { archiveBytes: 128 * 1024 * 1024, entryBytes: 32 * 1024 * 1024, totalBytes: 256 * 1024 * 1024, entries: 4096, depth: 32 } as const
export type SafariExportFile = { name: string; read: () => Buffer; inspectJsonType?: () => string | undefined }

/** Reject links at every component, including root. Never follow a linked profile. */
export function assertSafariPath(root: string, path: string): string {
  const base = resolve(root)
  const target = resolve(path)
  const rel = relative(base, target)
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw new Error('Safari path escapes its selected directory.')
  if (lstatSync(base).isSymbolicLink()) throw new Error('Safari symbolic links are not supported.')
  const canonicalBase = realpathSync(base)
  let current = canonicalBase
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part)
    if (lstatSync(current).isSymbolicLink()) throw new Error('Safari symbolic links are not supported.')
  }
  const canonicalTarget = resolve(canonicalBase, rel)
  if (realpathSync(target) !== canonicalTarget) throw new Error('Safari path did not resolve to the selected directory.')
  return canonicalTarget
}

export function readSafariFile(root: string, path: string, limit: number = SAFARI_FILE_LIMITS.entryBytes): Buffer {
  const safe = assertSafariPath(root, path)
  const fd = openSync(safe, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.size > limit) throw new Error('Safari file is not regular or exceeds the size limit.')
    const data = Buffer.alloc(stat.size)
    let offset = 0
    while (offset < data.length) {
      const n = readSync(fd, data, offset, data.length - offset, offset)
      if (!n) throw new Error('Safari file changed during the read.')
      offset += n
    }
    const after = fstatSync(fd)
    if (after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw new Error('Safari file changed during the read.')
    assertSafariPath(root, path)
    return data
  } finally { closeSync(fd) }
}

export function safariCrc32(data: Uint8Array): number {
  let crc = 0xffffffff
  for (const byte of data) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function safeEntryName(name: string): void {
  const hasControlCharacter = [...name].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  if (!name || name.includes('\\') || hasControlCharacter || name.startsWith('/') || /^[a-z]:/i.test(name) || name.split('/').some(part => part === '..' || part === '.')) {
    throw new Error('Safari archive contains an unsafe path.')
  }
}

/** Never materializes an archive entry on disk. Duplicate names retain their ordinals. */
export function safariZipFiles(data: Buffer): SafariExportFile[] {
  if (data.length > SAFARI_FILE_LIMITS.archiveBytes) throw new Error('Safari archive exceeds the size limit.')
  let end = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65557); i--) {
    if (data.readUInt32LE(i) === 0x06054b50 && i + 22 + data.readUInt16LE(i + 20) === data.length) { end = i; break }
  }
  if (end < 0) throw new Error('Invalid Safari ZIP directory.')
  const count = data.readUInt16LE(end + 10)
  const directorySize = data.readUInt32LE(end + 12)
  const directoryStart = data.readUInt32LE(end + 16)
  if (data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 6) !== 0 || data.readUInt16LE(end + 8) !== count || count === 0xffff || directoryStart === 0xffffffff || directorySize === 0xffffffff) throw new Error('Split and ZIP64 Safari archives are unsupported.')
  if (count > SAFARI_FILE_LIMITS.entries || directoryStart + directorySize !== end) throw new Error('Safari ZIP directory exceeds its bounds.')
  let offset = directoryStart
  let total = 0
  const result: SafariExportFile[] = []
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || data.readUInt32LE(offset) !== 0x02014b50) throw new Error('Damaged Safari ZIP directory.')
    const flags = data.readUInt16LE(offset + 8)
    const method = data.readUInt16LE(offset + 10)
    const crc = data.readUInt32LE(offset + 16)
    const compressed = data.readUInt32LE(offset + 20)
    const size = data.readUInt32LE(offset + 24)
    const nameLength = data.readUInt16LE(offset + 28)
    const next = offset + 46 + nameLength + data.readUInt16LE(offset + 30) + data.readUInt16LE(offset + 32)
    const mode = data.readUInt32LE(offset + 38) >>> 16
    const local = data.readUInt32LE(offset + 42)
    if (next > end || data.readUInt16LE(offset + 34) !== 0) throw new Error('Damaged Safari ZIP entry.')
    const rawName = data.subarray(offset + 46, offset + 46 + nameLength)
    const name = rawName.toString(flags & 0x800 ? 'utf8' : 'latin1')
    safeEntryName(name)
    if ((mode & 0xf000) !== 0 && (mode & 0xf000) !== 0x8000 && (mode & 0xf000) !== 0x4000) throw new Error('Safari ZIP links and special files are unsupported.')
    total += size
    if (size > SAFARI_FILE_LIMITS.entryBytes || total > SAFARI_FILE_LIMITS.totalBytes || compressed === 0xffffffff || local === 0xffffffff) throw new Error('Safari ZIP expansion exceeds the size limit.')
    if (local + 30 > directoryStart || data.readUInt32LE(local) !== 0x04034b50) throw new Error('Damaged Safari ZIP local header.')
    const localNameLength = data.readUInt16LE(local + 26)
    const start = local + 30 + localNameLength + data.readUInt16LE(local + 28)
    if (start + compressed > directoryStart || !data.subarray(local + 30, local + 30 + localNameLength).equals(rawName) || data.readUInt16LE(local + 8) !== method || data.readUInt16LE(local + 6) !== flags) throw new Error('Inconsistent Safari ZIP headers.')
    if (!name.endsWith('/') && !name.startsWith('__MACOSX/')) {
      const read = (): Buffer => {
        if (flags & 0x41) throw new Error('Encrypted Safari ZIP entries are unsupported.')
        if (method !== 0 && method !== 8) throw new Error('Unsupported Safari ZIP compression.')
        const body = data.subarray(start, start + compressed)
        const bytes = method === 0 ? Buffer.from(body) : inflateRawSync(body, { maxOutputLength: Math.max(1, size) })
        if (bytes.length !== size || safariCrc32(bytes) !== crc) { bytes.fill(0); throw new Error('Safari ZIP entry failed its size or checksum check.') }
        return bytes
      }
      result.push({ name, read, ...(name.toLowerCase().endsWith('.json') ? { inspectJsonType: () => inspectSafariJsonType(read) } : {}) })
    }
    offset = next
  }
  if (offset !== end) throw new Error('Inconsistent Safari ZIP directory size.')
  return result
}

export function safariExportFiles(inputPath: string): SafariExportFile[] {
  const path = resolve(inputPath)
  assertSafariPath(path, path)
  if (!lstatSync(path).isDirectory()) return safariZipFiles(readSafariFile(path, path, SAFARI_FILE_LIMITS.archiveBytes))
  const result: SafariExportFile[] = []
  let total = 0
  let visited = 0
  function walk(directory: string, depth: number): void {
    if (depth > SAFARI_FILE_LIMITS.depth) throw new Error('Safari export directory is too deeply nested.')
    for (const name of readdirSync(directory)) {
      if (++visited > SAFARI_FILE_LIMITS.entries) throw new Error('Safari export contains too many entries.')
      const file = assertSafariPath(path, join(directory, name))
      const stat = lstatSync(file)
      if (name.startsWith('.') || name === '__MACOSX') continue
      if (stat.isDirectory()) walk(file, depth + 1)
      else {
        if (!stat.isFile() || stat.size > SAFARI_FILE_LIMITS.entryBytes || (total += stat.size) > SAFARI_FILE_LIMITS.totalBytes) throw new Error('Safari export exceeds its file bounds.')
        const read = (): Buffer => readSafariFile(path, file)
        result.push({ name: relative(path, file).split(sep).join('/'), read,
          ...(name.toLowerCase().endsWith('.json') ? { inspectJsonType: () => inspectSafariJsonType(read) } : {}),
        })
      }
    }
  }
  walk(path, 0)
  return result
}
