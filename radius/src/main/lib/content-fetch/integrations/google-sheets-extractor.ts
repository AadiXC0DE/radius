/**
 * Google Sheets integration — fetches the `/export?format=zip` archive
 * and unpacks it into per-tab HTML strings.
 *
 * Uses a tiny zip-store reader (no compression support — Sheets exports
 * are stored uncompressed for HTML snapshots) so we don't pull in
 * `jszip`. If a deflated entry shows up we throw `PARSING` and the
 * caller can flip to a heavier reader later.
 */

import {
  IntegrationError,
  registerIntegration,
  type Integration,
  type IntegrationContext,
} from './integration-controller.ts'

export interface GoogleSheetsResponse {
  sheetId: string
  /** Per-tab HTML strings, in archive order. */
  tabs: { name: string; html: string }[]
}

const SHEET_ID_RE = /\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/

function parseSheetId(url: string): string | null {
  const m = SHEET_ID_RE.exec(url)
  return m ? m[1] : null
}

const ZIP_LFH_SIG = 0x04034b50 // local file header

function readUint16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8)
}

function readUint32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] | (buf[offset + 1] << 8) | (buf[offset + 2] << 16) | (buf[offset + 3] << 24)) >>> 0
  )
}

interface ZipEntry {
  name: string
  data: Uint8Array
  method: number
}

export function readStoredZip(buf: Uint8Array): ZipEntry[] {
  const entries: ZipEntry[] = []
  let i = 0
  while (i + 30 <= buf.length) {
    const sig = readUint32LE(buf, i)
    if (sig !== ZIP_LFH_SIG) break
    const method = readUint16LE(buf, i + 8)
    const compSize = readUint32LE(buf, i + 18)
    const uncompSize = readUint32LE(buf, i + 22)
    const nameLen = readUint16LE(buf, i + 26)
    const extraLen = readUint16LE(buf, i + 28)
    const nameStart = i + 30
    const dataStart = nameStart + nameLen + extraLen
    const name = new TextDecoder('utf-8').decode(buf.subarray(nameStart, nameStart + nameLen))
    const dataEnd = dataStart + compSize
    if (dataEnd > buf.length) break
    if (method !== 0) {
      throw new IntegrationError(
        'PARSING',
        `Sheets export contains a deflated entry (${name}); store-only zip reader cannot decompress`,
      )
    }
    if (uncompSize !== compSize) {
      throw new IntegrationError(
        'PARSING',
        `Sheets export entry ${name} has comp/uncomp size mismatch on store-only zip`,
      )
    }
    entries.push({
      name,
      data: buf.subarray(dataStart, dataEnd),
      method,
    })
    i = dataEnd
  }
  return entries
}

const INTEGRATION: Integration<GoogleSheetsResponse> = {
  name: 'google-sheets',
  version: 1,
  match(url: string): number | undefined {
    return /^https?:\/\/docs\.google\.com\/spreadsheets\//.test(url) ? 100 : undefined
  },
  async run(ctx: IntegrationContext): Promise<GoogleSheetsResponse> {
    const sheetId = parseSheetId(ctx.url)
    if (!sheetId) {
      throw new IntegrationError('VALIDATION', 'sheet id not found in URL', { url: ctx.url })
    }
    const exportURL = `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=zip`
    const headers: Record<string, string> = { Accept: 'application/zip' }
    if (ctx.cookieHeader) headers['Cookie'] = ctx.cookieHeader
    let resp: Response
    try {
      resp = await ctx.fetchWithSession(exportURL, { headers })
    } catch (err) {
      throw new IntegrationError('NETWORK', 'Sheets export fetch failed: ' + (err instanceof Error ? err.message : String(err)), { url: exportURL })
    }
    if (!resp.ok) {
      throw new IntegrationError('NETWORK', `Sheets export status=${resp.status}`, { url: exportURL, status: resp.status })
    }
    const buf = new Uint8Array(await resp.arrayBuffer())
    const entries = readStoredZip(buf)
    const htmlEntries = entries.filter((e) => /\.html?$/i.test(e.name))
    if (htmlEntries.length === 0) {
      throw new IntegrationError('VALIDATION', 'No HTML files found in Sheets export', { entries: entries.map((e) => e.name) })
    }
    const tabs = htmlEntries.map((e) => ({
      name: e.name.replace(/\.html?$/i, ''),
      html: new TextDecoder('utf-8').decode(e.data),
    }))
    return { sheetId, tabs }
  },
}

registerIntegration(INTEGRATION)

export const __test = { parseSheetId, readStoredZip }
