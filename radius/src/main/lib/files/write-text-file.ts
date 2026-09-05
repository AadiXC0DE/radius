import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { access, mkdir, mkdtemp, open, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, isAbsolute, join } from 'node:path'
import { nativeFileSaveStorage, type FileSaveStorage } from './file-save-storage'
import {
  BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES,
  type BrowserShellWriteTextFileRequest,
  type BrowserShellWriteTextFileResponse,
} from '@shared/files/contracts'

function textEncoding(buffer: Buffer): { encoding: 'utf8' | 'utf16le'; bom: Buffer; bigEndian: boolean } | null {
  const littleEndian = buffer[0] === 0xff && buffer[1] === 0xfe
  const bigEndian = buffer[0] === 0xfe && buffer[1] === 0xff
  if (littleEndian || bigEndian) {
    if (buffer.length % 2 !== 0) return null
    const body = Buffer.from(buffer.subarray(2))
    if (bigEndian) body.swap16()
    if (!Buffer.from(body.toString('utf16le'), 'utf16le').equals(body)) return null
    return { encoding: 'utf16le', bom: buffer.subarray(0, 2), bigEndian }
  }
  if (buffer.includes(0) || !Buffer.from(buffer.toString('utf8'), 'utf8').equals(buffer)) return null
  const hasBom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
  return { encoding: 'utf8', bom: buffer.subarray(0, hasBom ? 3 : 0), bigEndian: false }
}

export function textFileRevision(buffer: Buffer): string | null {
  return textEncoding(buffer) ? createHash('sha256').update(buffer).digest('hex') : null
}

async function readEditableFile(path: string): Promise<{ buffer: Buffer; mode: number }> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
  try {
    const stats = await handle.stat()
    if (!stats.isFile()) throw new Error('Path is not a regular file.')
    if (stats.size > BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES) throw new Error('File is too large to edit (1 MB maximum).')
    const buffer = Buffer.alloc(BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, length)
      if (bytesRead === 0) break
      length += bytesRead
    }
    if (length > BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES) throw new Error('File is too large to edit (1 MB maximum).')
    return { buffer: buffer.subarray(0, length), mode: stats.mode }
  } finally {
    await handle.close()
  }
}

let defaultWriter: Promise<ReturnType<typeof createTextFileWriter>> | undefined

export async function writeBrowserShellTextFile(request: BrowserShellWriteTextFileRequest): Promise<BrowserShellWriteTextFileResponse> {
  try {
    defaultWriter ??= nativeFileSaveStorage().then(createTextFileWriter).catch((error) => {
      defaultWriter = undefined
      throw error
    })
    return await (await defaultWriter)(request)
  } catch (error) {
    return { success: false, path: request?.path ?? '', error: error instanceof Error ? error.message : String(error) }
  }
}

export function createTextFileWriter(storage: FileSaveStorage) {
  const pendingWrites = new Map<string, Promise<BrowserShellWriteTextFileResponse>>()
  return async (request: BrowserShellWriteTextFileRequest): Promise<BrowserShellWriteTextFileResponse> => {
    const path = typeof request?.path === 'string' ? request.path : ''
    if (!isAbsolute(path) || typeof request?.content !== 'string' || !/^[a-f0-9]{64}$/.test(request?.expectedRevision ?? '')) {
      return { success: false, path, error: 'An absolute path, text content, and original file revision are required.' }
    }
    if (request.content.length > BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES || request.content.includes('\0')) {
      return { success: false, path, error: 'Only text files up to 1 MB can be saved.' }
    }
    try {
      const targetPath = await realpath(path)
      const previous = pendingWrites.get(targetPath)
      const pending = (async () => {
        await previous?.catch(() => undefined)
        return await writeRevision(targetPath, request, storage)
      })()
      pendingWrites.set(targetPath, pending)
      try {
        return await pending
      } finally {
        if (pendingWrites.get(targetPath) === pending) pendingWrites.delete(targetPath)
      }
    } catch (error) {
      return { success: false, path, error: error instanceof Error ? error.message : String(error) }
    }
  }
}

async function writeRevision(targetPath: string, request: BrowserShellWriteTextFileRequest, storage: FileSaveStorage): Promise<BrowserShellWriteTextFileResponse> {
  const conflict: BrowserShellWriteTextFileResponse = {
    success: false,
    path: request.path,
    conflict: true,
    error: 'This file changed on disk. Copy your edits or discard them and reopen the file before saving.',
  }
  const original = await readEditableFile(targetPath)
  if (textFileRevision(original.buffer) !== request.expectedRevision) return conflict
  await access(targetPath, constants.W_OK)
  const format = textEncoding(original.buffer)
  if (!format) throw new Error('This file cannot be safely edited as text.')
  const body = Buffer.from(request.content, format.encoding)
  if (body.toString(format.encoding) !== request.content) throw new Error('The edited text contains invalid characters.')
  if (format.bigEndian) body.swap16()
  const buffer = Buffer.concat([format.bom, body])
  if (buffer.length > BROWSER_SHELL_READ_TEXT_FILE_MAX_BYTES) throw new Error('File is too large to save (1 MB maximum).')
  const recoveryRoot = await storage.recoveryRoot(targetPath)
  await mkdir(recoveryRoot, { recursive: true, mode: 0o700 })
  const recoveryDirectory = await mkdtemp(join(recoveryRoot, 'save-'))
  const recoveryPath = join(recoveryDirectory, `previous-${basename(targetPath)}`)
  let exchangeAttempted = false
  let exchanged = false
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    handle = await open(recoveryPath, 'wx', original.mode & 0o777)
    await handle.writeFile(buffer)
    await handle.chmod(original.mode & 0o777)
    await handle.sync()
    const savedStats = await handle.stat()
    await handle.close()
    handle = undefined
    await writeFile(join(recoveryDirectory, 'record.json'), JSON.stringify({
      path: request.path, targetPath, expectedRevision: request.expectedRevision,
      savedRevision: textFileRevision(buffer), createdAt: new Date().toISOString(),
    }), { flag: 'wx', mode: 0o600 })
    const current = await readEditableFile(targetPath)
    if (await realpath(request.path) !== targetPath || !current.buffer.equals(original.buffer)) return conflict
    exchangeAttempted = true
    await storage.exchangeFiles(recoveryPath, targetPath)
    exchanged = true
    const displaced = await readEditableFile(recoveryPath)
    const saved = await readEditableFile(targetPath)
    if (!displaced.buffer.equals(original.buffer) || !saved.buffer.equals(buffer) || await realpath(request.path) !== targetPath) {
      return {
        success: false, path: request.path, conflict: true, recoveryPath,
        error: 'Another process changed this file during saving. Your draft may already be on disk. The displaced version was preserved; compare it with your draft before continuing.',
      }
    }
    return {
      success: true,
      path: request.path,
      revision: createHash('sha256').update(buffer).digest('hex'),
      sizeBytes: buffer.length,
      mtimeMs: savedStats.mtimeMs,
    }
  } catch (error) {
    if (!exchangeAttempted) throw error
    const description = exchanged
      ? 'The save completed, but its result could not be verified. The displaced version was preserved.'
      : 'The file exchange failed. Check the file on disk before retrying; a recovery candidate was preserved.'
    return {
      success: false, path: request.path, conflict: true, recoveryPath,
      error: `${description} ${error instanceof Error ? error.message : String(error)}`,
    }
  } finally {
    await handle?.close().catch(() => undefined)
    if (!exchangeAttempted) await rm(recoveryDirectory, { recursive: true, force: true }).catch(() => undefined)
  }
}
