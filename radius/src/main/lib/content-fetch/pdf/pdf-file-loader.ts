/**
 * Local-file PDF loader. Mirrors Dia's `PDFFileLoader`.
 */

import { promises as fs } from 'node:fs'
import { ContentFetchError } from '../../../../shared/content-fetch/content-fetch-models.ts'

export interface LoadedPDF {
  bytes: Uint8Array
  path: string
  size: number
}

export async function loadPDFFromPath(filePath: string): Promise<LoadedPDF> {
  let buf: Buffer
  try {
    buf = await fs.readFile(filePath)
  } catch (err) {
    throw new ContentFetchError(
      'invalidResponseData',
      'PDFFileLoader read failed: ' + (err instanceof Error ? err.message : String(err)),
      { filePath },
    )
  }
  if (buf.length === 0) {
    throw new ContentFetchError('invalidResponseData', 'PDFFileLoader empty file', { filePath })
  }
  // Sanity check magic bytes (%PDF-).
  if (
    buf.length < 5 ||
    buf[0] !== 0x25 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x44 ||
    buf[3] !== 0x46 ||
    buf[4] !== 0x2d
  ) {
    throw new ContentFetchError('invalidResponseData', 'PDFFileLoader: missing %PDF- header', { filePath })
  }
  return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), path: filePath, size: buf.length }
}
