/**
 * Extract large image bytes out of a chat event payload, replacing each with a
 * small blob reference. Pure and dependency-free (the byte sink is injected) so
 * it is unit-testable without touching disk.
 *
 * Handles the common shapes images arrive in:
 *   - `data:image/png;base64,...` data URLs on `data` / `url` / `content`
 *   - `{ type: 'image', data: '<base64>', mimeType: 'image/png' }`
 *   - `{ image: { data, mimeType } }` (browser-harness screenshot)
 *   - `{ type: 'image', source: { data, media_type } }` (Anthropic content)
 */

import type { CanonicalRadiusAgentEvent } from '@inspector/chat-core'
import { makeChatImageRef } from '../../../shared/chat/chat-blob-ref.ts'

/** Only file-back images at least this many base64 chars (~6KB decoded). */
export const MIN_IMAGE_BASE64_CHARS = 8_000

/** Keys whose string value may hold image bytes. */
const IMAGE_VALUE_KEYS = new Set(['data', 'url', 'content', 'image', 'source'])
/** Sibling keys that carry the mime type. */
const MIME_SIBLING_KEYS = ['mimeType', 'media_type', 'mediaType', 'mime', 'contentType']

export interface ChatImageBlobInput {
  turnId: string
  seq: number
  index: number
  base64: string
  mimeType: string
}

/** Persist the bytes somewhere and return a ref id, or null to leave inline. */
export type ChatImageBlobSink = (input: ChatImageBlobInput) => string | null

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseDataUrl(value: string): { mimeType: string; base64: string } | null {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(value)
  if (!match) return null
  return { mimeType: match[1], base64: match[2] }
}

function siblingMimeType(parent: Record<string, unknown>): string | null {
  for (const key of MIME_SIBLING_KEYS) {
    const value = parent[key]
    if (typeof value === 'string' && value.startsWith('image/')) return value
  }
  return null
}

function looksLikeBareBase64(value: string): boolean {
  if (value.length < MIN_IMAGE_BASE64_CHARS) return false
  // Cheap charset check on a prefix — full validation would be wasteful.
  return /^[A-Za-z0-9+/=\r\n]+$/.test(value.slice(0, 256))
}

export interface ExtractEventImageBlobsResult {
  event: CanonicalRadiusAgentEvent
  count: number
}

/**
 * Return a copy of `event` with large image byte fields replaced by blob refs.
 * The input is not mutated. `count` is the number of images extracted.
 */
export function extractEventImageBlobs(
  event: CanonicalRadiusAgentEvent,
  sink: ChatImageBlobSink,
): ExtractEventImageBlobsResult {
  let count = 0
  const turnId = typeof event.turnId === 'string' ? event.turnId : 'unknown-turn'
  const seq = typeof event.seq === 'number' ? event.seq : 0

  const tryExtract = (raw: string, mimeType: string): string | null => {
    const refId = sink({ turnId, seq, index: count, base64: raw, mimeType })
    if (refId === null) return null
    count += 1
    return makeChatImageRef(refId)
  }

  const visit = (value: unknown, parentMime: string | null): unknown => {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map((item) => visit(item, parentMime))
    if (!isRecord(value)) return value

    const mime = siblingMimeType(value) ?? parentMime
    const output: Record<string, unknown> = {}
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string' && IMAGE_VALUE_KEYS.has(key)) {
        const dataUrl = parseDataUrl(child)
        if (dataUrl) {
          output[key] = dataUrl.base64.length >= MIN_IMAGE_BASE64_CHARS
            ? tryExtract(dataUrl.base64, dataUrl.mimeType) ?? child
            : child
          continue
        }
        if (mime && looksLikeBareBase64(child)) {
          output[key] = tryExtract(child, mime) ?? child
          continue
        }
        output[key] = child
        continue
      }
      output[key] = visit(child, mime)
    }
    return output
  }

  const payload = visit(event.payload, null)
  if (count === 0) return { event, count: 0 }
  return { event: { ...event, payload: payload as CanonicalRadiusAgentEvent['payload'] }, count }
}
