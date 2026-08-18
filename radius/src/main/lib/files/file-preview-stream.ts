import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import { basename } from 'node:path'
import { Readable } from 'node:stream'

export const BROWSER_SHELL_FILE_PREVIEW_SCHEME = 'radius-file-preview'

const FILE_PREVIEW_TOKEN_TTL_MS = 60 * 60 * 1000
const FILE_PREVIEW_TOKEN_MAX_ENTRIES = 256

interface FilePreviewTokenEntry {
  filePath: string
  mimeType: string
  maxBytes: number
  lastAccessedAtMs: number
}

interface CreateFilePreviewUrlOptions {
  filePath: string
  mimeType: string
  maxBytes: number
}

interface ByteRange {
  start: number
  end: number
}

const filePreviewTokens = new Map<string, FilePreviewTokenEntry>()

function pruneFilePreviewTokens(nowMs: number): void {
  for (const [token, entry] of filePreviewTokens) {
    if (nowMs - entry.lastAccessedAtMs > FILE_PREVIEW_TOKEN_TTL_MS) {
      filePreviewTokens.delete(token)
    }
  }
  while (filePreviewTokens.size >= FILE_PREVIEW_TOKEN_MAX_ENTRIES) {
    const oldestToken = filePreviewTokens.keys().next().value as string | undefined
    if (!oldestToken) break
    filePreviewTokens.delete(oldestToken)
  }
}

export function createBrowserShellFilePreviewUrl({
  filePath,
  mimeType,
  maxBytes,
}: CreateFilePreviewUrlOptions): string {
  const nowMs = Date.now()
  pruneFilePreviewTokens(nowMs)
  const token = randomUUID()
  filePreviewTokens.set(token, {
    filePath,
    mimeType,
    maxBytes,
    lastAccessedAtMs: nowMs,
  })
  return `${BROWSER_SHELL_FILE_PREVIEW_SCHEME}://${token}/${encodeURIComponent(basename(filePath))}`
}

function parseByteRange(value: string | null, size: number): ByteRange | null {
  if (!value) return null
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value.trim())
  if (!match || (!match[1] && !match[2]) || size < 1) return null

  if (!match[1]) {
    const suffixLength = Number(match[2])
    if (!Number.isSafeInteger(suffixLength) || suffixLength < 1) return null
    return {
      start: Math.max(0, size - suffixLength),
      end: size - 1,
    }
  }

  const start = Number(match[1])
  const requestedEnd = match[2] ? Number(match[2]) : size - 1
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(requestedEnd) ||
    start < 0 ||
    start >= size ||
    requestedEnd < start
  ) {
    return null
  }
  return { start, end: Math.min(requestedEnd, size - 1) }
}

function responseHeaders(
  entry: FilePreviewTokenEntry,
  contentLength: number,
): Headers {
  return new Headers({
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'no-store',
    'Content-Length': String(contentLength),
    'Content-Type': entry.mimeType,
    'X-Content-Type-Options': 'nosniff',
  })
}

function errorResponse(status: number, message: string, size?: number): Response {
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Type': 'text/plain; charset=utf-8',
  })
  if (status === 416 && typeof size === 'number') {
    headers.set('Content-Range', `bytes */${size}`)
  }
  return new Response(message, { status, headers })
}

export async function handleBrowserShellFilePreviewRequest(request: Request): Promise<Response> {
  let token = ''
  try {
    const url = new URL(request.url)
    if (url.protocol !== `${BROWSER_SHELL_FILE_PREVIEW_SCHEME}:`) {
      return errorResponse(400, 'Invalid preview URL.')
    }
    token = url.hostname
  } catch {
    return errorResponse(400, 'Invalid preview URL.')
  }

  const nowMs = Date.now()
  pruneFilePreviewTokens(nowMs)
  const entry = filePreviewTokens.get(token)
  if (!entry) return errorResponse(404, 'Preview expired or was not found.')
  entry.lastAccessedAtMs = nowMs

  let handle
  try {
    handle = await open(entry.filePath, 'r')
    const stats = await handle.stat()
    if (!stats.isFile()) {
      await handle.close()
      return errorResponse(404, 'Preview file was not found.')
    }
    if (stats.size > entry.maxBytes) {
      await handle.close()
      return errorResponse(413, 'File is too large to preview.')
    }

    const rangeHeader = request.headers.get('range')
    const range = parseByteRange(rangeHeader, stats.size)
    if (rangeHeader && !range) {
      await handle.close()
      return errorResponse(416, 'Requested range is not satisfiable.', stats.size)
    }

    const start = range?.start ?? 0
    const end = range?.end ?? Math.max(0, stats.size - 1)
    const contentLength = stats.size === 0 ? 0 : end - start + 1
    const headers = responseHeaders(entry, contentLength)
    if (range) headers.set('Content-Range', `bytes ${start}-${end}/${stats.size}`)

    if (request.method === 'HEAD' || stats.size === 0) {
      await handle.close()
      return new Response(null, { status: range ? 206 : 200, headers })
    }

    const nodeStream = handle.createReadStream({
      autoClose: true,
      start,
      end,
    })
    const body = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>
    return new Response(body, { status: range ? 206 : 200, headers })
  } catch (error) {
    await handle?.close().catch(() => undefined)
    const code = (error as NodeJS.ErrnoException | undefined)?.code
    return errorResponse(
      code === 'ENOENT' ? 404 : 500,
      code === 'ENOENT' ? 'Preview file was not found.' : 'Unable to read preview file.',
    )
  }
}
