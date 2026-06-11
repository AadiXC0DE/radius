import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'

import { nativeImage } from 'electron'

import type { ChatAttachment } from '@inspector/contracts'

const CHAT_IMAGE_MIME_BY_EXTENSION: Record<string, string> = {
  '.apng': 'image/apng',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
}

// Images at or below this size ship as-is; larger ones are downscaled so the
// base64 data URL stays friendly to IPC and to provider limits (Anthropic
// rejects images over 5 MB).
const MAX_DIRECT_IMAGE_BYTES = 5 * 1024 * 1024
// Absolute ceiling — files above this are skipped without being read, so a
// mispick can never buffer hundreds of MB in the main process.
const MAX_READ_IMAGE_BYTES = 50 * 1024 * 1024
// Longest edge after downscaling. Providers downscale anything larger anyway
// (Claude recommends ≤1568px), so nothing the model can use is lost at 2048.
const MAX_IMAGE_EDGE_PX = 2048
const DOWNSCALE_JPEG_QUALITY = 82

interface PreparedImageData {
  mimeType: string
  bytes: Buffer
}

/**
 * Decode + downscale an oversized image so it fits MAX_DIRECT_IMAGE_BYTES.
 * Keeps PNG (transparency) when it fits, falls back to JPEG otherwise.
 * Returns null when the buffer can't be decoded (nativeImage only decodes
 * PNG/JPEG cross-platform) or still can't be encoded under the limit.
 */
function downscaleImage(bytes: Buffer, mimeType: string): PreparedImageData | null {
  const image = nativeImage.createFromBuffer(bytes)
  if (image.isEmpty()) return null
  const { width, height } = image.getSize()
  if (!width || !height) return null

  const resized = Math.max(width, height) > MAX_IMAGE_EDGE_PX
    ? image.resize(width >= height ? { width: MAX_IMAGE_EDGE_PX } : { height: MAX_IMAGE_EDGE_PX })
    : image

  // Photos (JPEG input) balloon when re-encoded as PNG — go straight to JPEG.
  if (mimeType !== 'image/jpeg') {
    const png = resized.toPNG()
    if (png.length > 0 && png.length <= MAX_DIRECT_IMAGE_BYTES) {
      return { mimeType: 'image/png', bytes: png }
    }
  }
  const jpeg = resized.toJPEG(DOWNSCALE_JPEG_QUALITY)
  if (jpeg.length > 0 && jpeg.length <= MAX_DIRECT_IMAGE_BYTES) {
    return { mimeType: 'image/jpeg', bytes: jpeg }
  }
  return null
}

export async function createChatImageAttachmentsFromPaths(filePaths: string[]): Promise<ChatAttachment[]> {
  const attachments = await Promise.all(filePaths.map((filePath) => createChatImageAttachmentFromPath(filePath)))
  return attachments.filter((attachment): attachment is ChatAttachment => attachment !== null)
}

export async function createChatImageAttachmentFromPath(filePath: string): Promise<ChatAttachment | null> {
  const extension = extname(filePath).toLowerCase()
  const pickedMimeType = CHAT_IMAGE_MIME_BY_EXTENSION[extension]
  if (!pickedMimeType) return null

  try {
    const fileStats = await stat(filePath)
    if (fileStats.size > MAX_READ_IMAGE_BYTES) {
      console.warn('[browser-shell] picked image is too large to attach, skipping', filePath, fileStats.size)
      return null
    }

    const original = await readFile(filePath)
    const prepared: PreparedImageData | null = original.length <= MAX_DIRECT_IMAGE_BYTES
      ? { mimeType: pickedMimeType, bytes: original }
      : downscaleImage(original, pickedMimeType)
    if (!prepared) {
      console.warn(
        '[browser-shell] picked image is too large to attach and could not be downscaled, skipping',
        filePath,
        original.length,
      )
      return null
    }

    const { mimeType, bytes } = prepared
    return {
      id: `picked-image-${randomUUID()}`,
      absolutePath: filePath,
      originalName: basename(filePath) || 'image',
      mimeType,
      size: bytes.length,
      createdAt: Math.round(fileStats.mtimeMs),
      dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
    }
  } catch (error) {
    console.warn('[browser-shell] failed to prepare picked image attachment', filePath, error)
    return null
  }
}
