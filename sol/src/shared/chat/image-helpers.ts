/**
 * Pure helpers and shared types for working with browser-shell image
 * attachments. Lives in `shared/` so both renderer-side validation and
 * main-process runners can use the same
 * primitives without depending on Electron or any provider SDK.
 */

/**
 * Provider-neutral, validated image attachment surfaced to all
 * browser-shell runners. The shared turn builder validates mime/data-URL
 * shape once; individual runners then map this into whatever their
 * downstream SDK / RPC expects.
 */
export interface PreparedImageAttachment {
  /** Provider-safe image MIME type (e.g. `image/png`). */
  mimeType: string
  /** Original file name supplied by the renderer, or `'image'` as a fallback. */
  fileName: string
  /** Full `data:image/...;base64,...` URL. */
  dataUrl: string
  /** Base64 payload with the `data:...;base64,` prefix stripped. */
  base64Data: string
  /** Original MIME type before provider normalization (for example `image/svg+xml`). */
  originalMimeType?: string
  /** Original text source for vector formats that were rasterized before provider send. */
  sourceText?: string
  /** True when `sourceText` was clipped before inclusion in the prompt. */
  sourceTextTruncated?: boolean
}

/**
 * Returns the base64 payload portion of a `data:` URL with the
 * `data:...;base64,` prefix stripped. Returns an empty string when the
 * input is not a well-formed data URL (no comma).
 */
export function stripDataUrlPrefix(dataUrl: string): string {
  const commaIndex = dataUrl.indexOf(',')
  if (commaIndex === -1) return ''
  return dataUrl.slice(commaIndex + 1)
}

const PROVIDER_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
])

export function isProviderImageMimeType(mimeType: string): boolean {
  return PROVIDER_IMAGE_MIME_TYPES.has(mimeType.toLowerCase())
}

/**
 * Mapping from `image/*` MIME type to the on-disk extension used when
 * materializing browser-shell base64 attachments to temp files. Used
 * by runners to give local image paths sensible suffixes
 * that match the renderer's accept list and the model's vision
 * capabilities.
 */
const MIME_TO_EXTENSION: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/apng': 'apng',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

/**
 * Returns the file extension (without the leading dot) for the given
 * image MIME type, or `'bin'` when the MIME type is unknown.
 */
export function extensionForMime(mimeType: string): string {
  return MIME_TO_EXTENSION[mimeType.toLowerCase()] ?? 'bin'
}
