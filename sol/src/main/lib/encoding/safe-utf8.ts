import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { appendFile as appendFileAsync, writeFile as writeFileAsync } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const REPLACEMENT_CHARACTER = 0xfffd
const TWO_BYTE_SENTINEL = '\u0100'

function writeUtf8CodePoint(out: Buffer, offset: number, codePoint: number): number {
  if (codePoint < 0x80) {
    out[offset++] = codePoint
  } else if (codePoint < 0x800) {
    out[offset++] = 0xc0 | (codePoint >> 6)
    out[offset++] = 0x80 | (codePoint & 0x3f)
  } else if (codePoint < 0x10000) {
    out[offset++] = 0xe0 | (codePoint >> 12)
    out[offset++] = 0x80 | ((codePoint >> 6) & 0x3f)
    out[offset++] = 0x80 | (codePoint & 0x3f)
  } else {
    out[offset++] = 0xf0 | (codePoint >> 18)
    out[offset++] = 0x80 | ((codePoint >> 12) & 0x3f)
    out[offset++] = 0x80 | ((codePoint >> 6) & 0x3f)
    out[offset++] = 0x80 | (codePoint & 0x3f)
  }
  return offset
}

// Avoid Node's simdutf Latin-1 -> UTF-8 fast path in affected Electron builds.
export function encodeUtf8(str: string): Buffer {
  const out = Buffer.allocUnsafe(str.length * 4)
  let offset = 0
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        const codePoint = 0x10000 + ((code & 0x3ff) << 10) + (next & 0x3ff)
        offset = writeUtf8CodePoint(out, offset, codePoint)
        i++
      } else {
        offset = writeUtf8CodePoint(out, offset, REPLACEMENT_CHARACTER)
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      offset = writeUtf8CodePoint(out, offset, REPLACEMENT_CHARACTER)
    } else {
      offset = writeUtf8CodePoint(out, offset, code)
    }
  }
  return out.subarray(0, offset)
}

export function writeUtf8FileSync(filePath: string, contents: string): void {
  writeFileSync(filePath, encodeUtf8(contents))
}

export function appendUtf8FileSync(filePath: string, contents: string): void {
  appendFileSync(filePath, encodeUtf8(contents))
}

export async function writeUtf8File(
  filePath: string,
  contents: string,
  options?: Parameters<typeof writeFileAsync>[2],
): Promise<void> {
  await writeFileAsync(filePath, encodeUtf8(contents), options)
}

export async function appendUtf8File(
  filePath: string,
  contents: string,
  options?: Parameters<typeof appendFileAsync>[2],
): Promise<void> {
  await appendFileAsync(filePath, encodeUtf8(contents), options)
}

export function writeUtf8ToWritable(writable: { write(chunk: Buffer): unknown }, contents: string): unknown {
  return writable.write(encodeUtf8(contents))
}

export function writeJsonLineToWritable(writable: { write(chunk: Buffer): unknown }, value: unknown): unknown {
  return writeUtf8ToWritable(writable, `${JSON.stringify(value)}\n`)
}

export function writeUtf8Atomic(filePath: string, contents: string): void {
  mkdirSync(dirname(filePath), { recursive: true })
  const tempPath = join(
    dirname(filePath),
    `.${basename(filePath)}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`,
  )
  try {
    writeUtf8FileSync(tempPath, contents)
    renameSync(tempPath, filePath)
  } catch (error) {
    rmSync(tempPath, { force: true })
    throw error
  }
}

export function writeJsonAtomic(
  filePath: string,
  value: unknown,
  options: { space?: number; trailingNewline?: boolean } = {},
): void {
  const json = JSON.stringify(value, null, options.space)
  writeUtf8Atomic(filePath, `${json}${options.trailingNewline === false ? '' : '\n'}`)
}

export function needsTwoByteUtf8Workaround(value: string): boolean {
  if (value.length < 64) return false
  let hasHighByte = false
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code > 0xff) return false
    if (code >= 0x80) hasHighByte = true
  }
  return hasHighByte
}

export function forceTwoByteString(value: string): string {
  return (TWO_BYTE_SENTINEL + value).slice(1)
}

export function normalizeStringForUtf8Boundary(value: string): string {
  return needsTwoByteUtf8Workaround(value) ? forceTwoByteString(value) : value
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

export function normalizeSqliteBindValue(value: unknown): unknown {
  if (typeof value === 'string') return normalizeStringForUtf8Boundary(value)
  if (!isPlainObject(value)) return value

  let changed = false
  const normalized: Record<string, unknown> = Object.create(Object.getPrototypeOf(value))
  for (const key of Object.getOwnPropertyNames(value)) {
    const current = value[key]
    const shouldNormalize = typeof current === 'string' && needsTwoByteUtf8Workaround(current)
    const next = shouldNormalize ? forceTwoByteString(current) : current
    normalized[key] = next
    changed ||= shouldNormalize
  }
  return changed ? normalized : value
}

export function normalizeSqliteBindArgs(args: readonly unknown[]): unknown[] {
  return args.map((arg) => normalizeSqliteBindValue(arg))
}
