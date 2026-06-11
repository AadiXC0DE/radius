import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'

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

export async function createChatImageAttachmentsFromPaths(filePaths: string[]): Promise<ChatAttachment[]> {
  const attachments = await Promise.all(filePaths.map((filePath) => createChatImageAttachmentFromPath(filePath)))
  return attachments.filter((attachment): attachment is ChatAttachment => attachment !== null)
}

export async function createChatImageAttachmentFromPath(filePath: string): Promise<ChatAttachment | null> {
  const extension = extname(filePath).toLowerCase()
  const mimeType = CHAT_IMAGE_MIME_BY_EXTENSION[extension]
  if (!mimeType) return null

  try {
    const [fileStats, bytes] = await Promise.all([stat(filePath), readFile(filePath)])
    return {
      id: `picked-image-${randomUUID()}`,
      absolutePath: filePath,
      originalName: basename(filePath) || 'image',
      mimeType,
      size: fileStats.size,
      createdAt: Math.round(fileStats.mtimeMs),
      dataUrl: `data:${mimeType};base64,${bytes.toString('base64')}`,
    }
  } catch (error) {
    console.warn('[browser-shell] failed to prepare picked image attachment', filePath, error)
    return null
  }
}
