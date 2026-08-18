/**
 * Chat image blob references.
 *
 * Large screenshot/image bytes are extracted from chat events at the journal
 * storage boundary and written to a disk-backed blob store; the event payload
 * keeps only a small reference string in place of the base64. The renderer
 * resolves the reference back to displayable bytes on demand (only for images
 * that are actually on screen), so multi-MB base64 never sits resident in the
 * renderer heap for historical turns.
 *
 * The prefix matches chat-ui's existing `SCREENSHOT_REF_PREFIX` so the existing
 * reader path (`parseScreenshotRef`) recognizes it.
 */

export const CHAT_IMAGE_REF_PREFIX = '__INSPECTOR_IMG_REF__:'

export function isChatImageRef(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(CHAT_IMAGE_REF_PREFIX)
}

export function makeChatImageRef(refId: string): string {
  return `${CHAT_IMAGE_REF_PREFIX}${refId}`
}

export function parseChatImageRefId(value: unknown): string | null {
  if (!isChatImageRef(value)) return null
  const refId = value.slice(CHAT_IMAGE_REF_PREFIX.length).trim()
  return refId.length > 0 ? refId : null
}
