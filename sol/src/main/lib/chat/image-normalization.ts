import sharp from 'sharp'

import type { ChatAttachment } from '@inspector/contracts'
import {
  isProviderImageMimeType,
  type PreparedImageAttachment,
} from '../../../shared/chat/image-helpers.ts'

const PNG_MIME_TYPE = 'image/png'
const SVG_MIME_TYPE = 'image/svg+xml'
const MAX_RASTER_INPUT_BYTES = 50 * 1024 * 1024
const MAX_SVG_SOURCE_CHARS = 64_000
const MAX_IMAGE_EDGE_PX = 2048
const SVG_RASTER_DENSITY = 192
const SHARP_LIMIT_INPUT_PIXELS = MAX_IMAGE_EDGE_PX * MAX_IMAGE_EDGE_PX * 4

export type ProviderImagePayload = { type: 'image'; data: string; mimeType: string }

export interface NormalizedChatAttachmentForProvider {
  fileName: string
  originalMimeType: string
  image?: PreparedImageAttachment
  sourceText?: string
  sourceTextTruncated?: boolean
}

interface ParsedImageDataUrl {
  mimeType: string
  base64Data: string
  bytes: Buffer
}

function normalizeImageMimeType(mimeType: string | undefined): string {
  const normalized = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  return normalized === 'image/jpg' ? 'image/jpeg' : normalized
}

function parseImageDataUrl(dataUrl: string): ParsedImageDataUrl | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl.trim())
  if (!match) return null

  const mimeType = normalizeImageMimeType(match[1])
  if (!mimeType.startsWith('image/')) return null

  const base64Data = (match[2] ?? '').replace(/\s/g, '')
  if (!base64Data) return null

  const bytes = Buffer.from(base64Data, 'base64')
  if (bytes.length === 0) return null

  return { mimeType, base64Data, bytes }
}

function decodeSvgSource(bytes: Buffer): { sourceText: string; truncated: boolean } | undefined {
  const raw = bytes.toString('utf8').replace(/^\uFEFF/, '').trim()
  if (!raw) return undefined
  if (raw.length <= MAX_SVG_SOURCE_CHARS) {
    return { sourceText: raw, truncated: false }
  }
  return {
    sourceText: `${raw.slice(0, MAX_SVG_SOURCE_CHARS)}\n<!-- SVG source truncated to ${MAX_SVG_SOURCE_CHARS} characters before prompting. -->`,
    truncated: true,
  }
}

async function rasterizeToPng(bytes: Buffer): Promise<Buffer | null> {
  if (bytes.length > MAX_RASTER_INPUT_BYTES) return null

  try {
    return await sharp(bytes, {
      density: SVG_RASTER_DENSITY,
      limitInputPixels: SHARP_LIMIT_INPUT_PIXELS,
    })
      .resize({
        width: MAX_IMAGE_EDGE_PX,
        height: MAX_IMAGE_EDGE_PX,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .png()
      .toBuffer()
  } catch (error) {
    console.warn(
      '[browser-shell] failed to normalize image attachment for provider',
      error instanceof Error ? error.message : String(error),
    )
    return null
  }
}

function preparedImage({
  base64Data,
  fileName,
  mimeType,
  originalMimeType,
  sourceText,
  sourceTextTruncated,
}: {
  base64Data: string
  fileName: string
  mimeType: string
  originalMimeType?: string
  sourceText?: string
  sourceTextTruncated?: boolean
}): PreparedImageAttachment {
  return {
    mimeType,
    fileName,
    dataUrl: `data:${mimeType};base64,${base64Data}`,
    base64Data,
    ...(originalMimeType && originalMimeType !== mimeType ? { originalMimeType } : {}),
    ...(sourceText ? { sourceText } : {}),
    ...(sourceTextTruncated ? { sourceTextTruncated } : {}),
  }
}

export async function normalizeChatAttachmentForProvider(
  attachment: ChatAttachment,
): Promise<NormalizedChatAttachmentForProvider | null> {
  const dataUrl = typeof attachment.dataUrl === 'string' ? attachment.dataUrl : ''
  const parsed = parseImageDataUrl(dataUrl)
  if (!parsed) return null

  const originalMimeType = normalizeImageMimeType(attachment.mimeType) || parsed.mimeType
  const fileName = attachment.originalName?.trim() || 'image'
  const svgSource = parsed.mimeType === SVG_MIME_TYPE
    ? decodeSvgSource(parsed.bytes)
    : undefined

  if (isProviderImageMimeType(parsed.mimeType)) {
    return {
      fileName,
      originalMimeType,
      image: preparedImage({
        base64Data: parsed.base64Data,
        fileName,
        mimeType: parsed.mimeType,
        originalMimeType,
        sourceText: svgSource?.sourceText,
        sourceTextTruncated: svgSource?.truncated,
      }),
      ...(svgSource ? {
        sourceText: svgSource.sourceText,
        sourceTextTruncated: svgSource.truncated,
      } : {}),
    }
  }

  const pngBytes = await rasterizeToPng(parsed.bytes)
  if (!pngBytes) {
    return {
      fileName,
      originalMimeType,
      ...(svgSource ? {
        sourceText: svgSource.sourceText,
        sourceTextTruncated: svgSource.truncated,
      } : {}),
    }
  }

  const base64Data = pngBytes.toString('base64')
  return {
    fileName,
    originalMimeType,
    image: preparedImage({
      base64Data,
      fileName,
      mimeType: PNG_MIME_TYPE,
      originalMimeType,
      sourceText: svgSource?.sourceText,
      sourceTextTruncated: svgSource?.truncated,
    }),
    ...(svgSource ? {
      sourceText: svgSource.sourceText,
      sourceTextTruncated: svgSource.truncated,
    } : {}),
  }
}

export async function normalizeProviderImageForPi(
  image: ProviderImagePayload,
): Promise<ProviderImagePayload | null> {
  const mimeType = normalizeImageMimeType(image.mimeType)
  const normalized = await normalizeChatAttachmentForProvider({
    originalName: 'image',
    mimeType,
    dataUrl: `data:${mimeType};base64,${image.data}`,
  })
  if (!normalized?.image) return null
  return {
    type: 'image',
    mimeType: normalized.image.mimeType,
    data: normalized.image.base64Data,
  }
}

export async function normalizeProviderImagesForPi(
  images: ProviderImagePayload[] | undefined,
): Promise<ProviderImagePayload[] | undefined> {
  if (!images?.length) return undefined
  const normalized = (
    await Promise.all(images.map((image) => normalizeProviderImageForPi(image)))
  ).filter((image): image is ProviderImagePayload => Boolean(image))
  return normalized.length > 0 ? normalized : undefined
}
