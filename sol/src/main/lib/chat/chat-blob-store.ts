/**
 * Disk-backed store for chat image blobs extracted from event payloads.
 *
 * Bytes live under `<sol state>/chat-blobs/<turnId>/<seq>-<index>.<ext>`; the
 * ref id is the path relative to the store root, so a ref resolves back to its
 * file without any index. Writes are best-effort: on any failure `store`
 * returns null and the caller keeps the image inline (correctness over the
 * memory optimization).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import type { ChatImageBlobInput } from './chat-event-blobs.ts'

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
}
const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
}

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+$/
// `<turnId>/<seq>-<index>.<ext>`
const SAFE_REF_ID = /^[A-Za-z0-9_-]+\/\d+-\d+\.[a-z0-9]+$/

function extForMime(mimeType: string): string {
  return MIME_TO_EXT[mimeType.toLowerCase()] ?? 'bin'
}

function mimeForExt(ext: string): string {
  return EXT_TO_MIME[ext.toLowerCase()] ?? 'application/octet-stream'
}

export interface ChatBlobReadResult {
  mimeType: string
  base64: string
}

export class ChatBlobStore {
  constructor(private readonly rootDir: string) {}

  /** Write the bytes and return the ref id, or null on any failure. */
  store(input: ChatImageBlobInput): string | null {
    const turnSegment = SAFE_SEGMENT.test(input.turnId) ? input.turnId : null
    if (!turnSegment) return null
    if (!Number.isFinite(input.seq) || !Number.isFinite(input.index)) return null
    try {
      const ext = extForMime(input.mimeType)
      const refId = `${turnSegment}/${Math.floor(input.seq)}-${Math.floor(input.index)}.${ext}`
      const filePath = path.join(this.rootDir, refId)
      mkdirSync(path.dirname(filePath), { recursive: true })
      writeFileSync(filePath, Buffer.from(input.base64, 'base64'))
      return refId
    } catch {
      return null
    }
  }

  /** Resolve a ref id back to displayable bytes, or null if missing/invalid. */
  read(refId: string): ChatBlobReadResult | null {
    if (typeof refId !== 'string' || !SAFE_REF_ID.test(refId)) return null
    try {
      const filePath = path.join(this.rootDir, refId)
      // Defense in depth: never escape the store root.
      if (!filePath.startsWith(this.rootDir + path.sep)) return null
      if (!existsSync(filePath)) return null
      const ext = path.extname(filePath).slice(1)
      const bytes = readFileSync(filePath)
      return { mimeType: mimeForExt(ext), base64: bytes.toString('base64') }
    } catch {
      return null
    }
  }
}
