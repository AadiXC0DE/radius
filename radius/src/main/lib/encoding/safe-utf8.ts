import { randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { appendFile as appendFileAsync, writeFile as writeFileAsync } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'

const REPLACEMENT_CHARACTER = 0xfffd
const TWO_BYTE_SENTINEL = '\u0100'
const MAX_SQLITE_TEXT_BIND_CHARS = 16_000_000

export type SqliteBindScalar = string | number | null | Uint8Array
export type SqliteBindArg = SqliteBindScalar | Record<string, SqliteBindScalar>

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

function truncateSqliteTextBind(value: string): string {
  if (value.length <= MAX_SQLITE_TEXT_BIND_CHARS) return value
  return `${value.slice(0, MAX_SQLITE_TEXT_BIND_CHARS)}\n... truncated ${value.length - MAX_SQLITE_TEXT_BIND_CHARS} chars before SQLite bind ...`
}

function normalizeSqliteTextBind(value: string): string {
  return normalizeStringForUtf8Boundary(truncateSqliteTextBind(value))
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isNamedSqliteParametersObject(value: unknown): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false
  const keys = Object.keys(value)
  return keys.length > 0 && keys.every((key) => key.startsWith('$') || key.startsWith(':') || key.startsWith('@'))
}

function stringifySqliteBindObject(value: object): string {
  const seen = new WeakSet<object>()
  try {
    const json = JSON.stringify(value, (_key, current: unknown) => {
      if (current === undefined || typeof current === 'function' || typeof current === 'symbol') return undefined
      if (typeof current === 'bigint') return current.toString()
      if (typeof current === 'number') return Number.isFinite(current) ? current : null
      if (typeof current === 'string') return normalizeSqliteTextBind(current)
      if (current && typeof current === 'object') {
        if (seen.has(current)) return '[Circular]'
        seen.add(current)
      }
      return current
    })
    if (typeof json === 'string') return json
  } catch {
    // Fall through to a stable, bind-safe description.
  }
  return Object.prototype.toString.call(value)
}

export function normalizeSqliteBindValue(value: unknown): SqliteBindScalar {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return normalizeSqliteTextBind(value)
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'bigint') return value.toString()
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'function' || typeof value === 'symbol') return null
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : null
  if (value instanceof URL) return value.toString()
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  }
  if (typeof value === 'object') return normalizeSqliteTextBind(stringifySqliteBindObject(value))
  return null
}

function normalizeNamedSqliteParameters(value: Record<string, unknown>): Record<string, SqliteBindScalar> {
  const normalized: Record<string, SqliteBindScalar> = {}
  for (const key of Object.keys(value)) {
    normalized[key] = normalizeSqliteBindValue(value[key])
  }
  return normalized
}

export function normalizeSqliteBindArg(value: unknown): SqliteBindArg {
  if (isNamedSqliteParametersObject(value)) return normalizeNamedSqliteParameters(value)
  return normalizeSqliteBindValue(value)
}

export function normalizeSqliteBindArgs(args: readonly unknown[]): SqliteBindArg[] {
  return args.map((arg) => normalizeSqliteBindArg(arg))
}
