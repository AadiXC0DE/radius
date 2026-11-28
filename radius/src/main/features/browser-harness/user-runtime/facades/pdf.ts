import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import type { WebContents } from 'electron'

import type { BrowserRunReviewRecorder } from '../action-trace.ts'
import { ensureBrowserRunCommandAllowed } from '../security/command-guard.ts'

const execFileAsync = promisify(execFile)

const MAX_PDF_BYTES = 20 * 1024 * 1024
const DEFAULT_MAX_CHARS = 32_000
const HARD_MAX_CHARS = 100_000
const DEFAULT_TIMEOUT_MS = 20_000
const HARD_TIMEOUT_MS = 30_000
const PDF_EXTRACT_MAX_BUFFER = 16 * 1024 * 1024

const JXA_PDF_EXTRACT = [
  'function run(argv) {',
  '  ObjC["import"]("PDFKit");',
  '  var doc = $.PDFDocument.alloc.initWithURL($.NSURL.fileURLWithPath(argv[0]));',
  '  if (!doc || doc.isNil()) return JSON.stringify({ ok: false, error: "PDF could not be opened by PDFKit" });',
  '  var n = Number(doc.pageCount) || 0;',
  '  var pages = [];',
  '  for (var i = 0; i < n; i++) {',
  '    var page = doc.pageAtIndex(i);',
  '    var s = page ? ObjC.unwrap(page.string) : "";',
  '    if (s && s.trim()) pages.push("--- Page " + (i + 1) + " ---\\n" + s.trim());',
  '  }',
  '  return JSON.stringify({ ok: true, pageCount: n, text: pages.join("\\n\\n") });',
  '}',
].join('\n')

export type PdfExtractResult = {
  url: string
  pageCount: number | null
  text: string
  truncated: boolean
  charCount: number
}

export async function extractPdfTextFromFile(filePath: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<{ pageCount: number | null; text: string }> {
  if (process.platform === 'darwin') {
    const { stdout } = await execFileAsync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', JXA_PDF_EXTRACT, '--', filePath], {
      timeout: timeoutMs,
      maxBuffer: PDF_EXTRACT_MAX_BUFFER,
    })
    const parsed = JSON.parse(String(stdout ?? '').trim()) as { ok?: boolean; pageCount?: number; text?: string; error?: string }
    if (!parsed.ok) throw new Error(parsed.error || 'PDF text extraction failed')
    return { pageCount: typeof parsed.pageCount === 'number' ? parsed.pageCount : null, text: parsed.text ?? '' }
  }
  const { stdout } = await execFileAsync('pdftotext', ['-layout', filePath, '-'], {
    timeout: timeoutMs,
    maxBuffer: PDF_EXTRACT_MAX_BUFFER,
  })
  return { pageCount: null, text: String(stdout ?? '').trim() }
}

export async function extractPdfTextFromBuffer(
  buffer: Buffer,
  { timeoutMs = DEFAULT_TIMEOUT_MS, extractor = extractPdfTextFromFile }: {
    timeoutMs?: number
    extractor?: (filePath: string, timeoutMs: number) => Promise<{ pageCount: number | null; text: string }>
  } = {},
): Promise<{ pageCount: number | null; text: string }> {
  if (buffer.byteLength === 0) throw new Error('PDF response was empty')
  if (buffer.byteLength > MAX_PDF_BYTES) throw new Error(`PDF exceeds ${MAX_PDF_BYTES} byte limit`)
  const header = buffer.subarray(0, Math.min(1024, buffer.length)).toString('latin1')
  if (!header.includes('%PDF-')) {
    throw new Error('Response does not appear to be a PDF document (missing %PDF- header); try tab.screenshot() instead.')
  }
  const tempPath = join(tmpdir(), `radius-pdf-${randomBytes(8).toString('hex')}.pdf`)
  await writeFile(tempPath, buffer, { mode: 0o600 })
  try {
    return await extractor(tempPath, timeoutMs)
  } finally {
    await unlink(tempPath).catch(() => undefined)
  }
}

export function resolvePdfTargetUrl(inputUrl: unknown, currentTabUrl: string): string {
  const raw = typeof inputUrl === 'string' && inputUrl.trim() ? inputUrl.trim() : currentTabUrl
  if (!raw) throw new Error('tab.pdf.extractText requires an active http(s) tab URL or an explicit PDF URL.')
  let parsed: URL
  try {
    parsed = currentTabUrl ? new URL(raw, currentTabUrl) : new URL(raw)
  } catch {
    throw new Error(`Invalid PDF URL: ${JSON.stringify(raw)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`tab.pdf.extractText only supports http(s) URLs; got ${parsed.protocol}`)
  }
  return parsed.href
}

export async function readBoundedResponseBuffer(response: Response, maxBytes = MAX_PDF_BYTES): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`PDF exceeds ${maxBytes} byte limit`)
  }
  if (!response.body || typeof response.body.getReader !== 'function') {
    const buf = Buffer.from(await response.arrayBuffer())
    if (buf.byteLength > maxBytes) throw new Error(`PDF exceeds ${maxBytes} byte limit`)
    return buf
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`PDF exceeds ${maxBytes} byte limit`)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, totalBytes)
}

export function createPdfFacade(options: {
  wc: WebContents
  recordReview?: BrowserRunReviewRecorder
}): Record<string, unknown> {
  const { wc, recordReview } = options
  return {
    extractText: async (
      urlOrOptions?: string | { url?: string; maxChars?: number; timeoutMs?: number },
      maybeOptions?: { maxChars?: number; timeoutMs?: number },
    ): Promise<PdfExtractResult> => {
      const explicitUrl = typeof urlOrOptions === 'string' ? urlOrOptions : urlOrOptions?.url
      const opts = typeof urlOrOptions === 'object' && urlOrOptions !== null ? urlOrOptions : (maybeOptions ?? {})
      const maxChars = Math.max(500, Math.min(Number(opts.maxChars) || DEFAULT_MAX_CHARS, HARD_MAX_CHARS))
      const timeoutMs = Math.max(1_000, Math.min(Number(opts.timeoutMs) || DEFAULT_TIMEOUT_MS, HARD_TIMEOUT_MS))
      const resolvedUrl = resolvePdfTargetUrl(explicitUrl, wc.getURL())
      await ensureBrowserRunCommandAllowed({ kind: 'targetUrl', action: 'tab.pdf.extractText', url: resolvedUrl })

      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      let buffer: Buffer
      try {
        const response = await wc.session.fetch(resolvedUrl, { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status} fetching PDF ${resolvedUrl}`)
        buffer = await readBoundedResponseBuffer(response, MAX_PDF_BYTES)
      } finally {
        clearTimeout(timer)
      }

      const extracted = await extractPdfTextFromBuffer(buffer, { timeoutMs })
      const fullText = extracted.text
      const truncated = fullText.length > maxChars
      const text = truncated ? `${fullText.slice(0, maxChars)}\n... [${fullText.length - maxChars} characters omitted]` : fullText
      recordReview?.({
        action: 'READ',
        source: 'tab.pdf.extractText',
        ok: true,
        target: resolvedUrl,
      })
      return {
        url: resolvedUrl,
        pageCount: extracted.pageCount,
        text,
        truncated,
        charCount: fullText.length,
      }
    },
  }
}
