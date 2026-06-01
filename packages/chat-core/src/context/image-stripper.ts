/**
 * Image Stripper
 * 
 * Removes images from older messages to save context.
 * Images consume significant context (~1000-2000 tokens each)
 * so stripping them from older messages can recover substantial space.
 */

import type { ChatMessageLike } from '@inspector/contracts'
import type { ImageStrippingConfig, ImageStrippingResult, ContextMessageMetadata } from './types'
import { DEFAULT_IMAGE_STRIPPING_CONFIG } from './config'

// ============================================================================
// Constants
// ============================================================================

/**
 * Estimated tokens per image (for vision encoding)
 */
const TOKENS_PER_IMAGE = 1500

/**
 * Estimated bytes per base64-encoded image
 */
const AVG_IMAGE_BYTES = 500000 // ~500KB

// ============================================================================
// Types
// ============================================================================

interface ImageInfo {
  /** Message ID containing the image */
  messageId: string
  /** Index of the part in the message */
  partIndex: number
  /** Type of image part */
  partType: 'image' | 'file' | 'attachment'
  /** Original file name if available */
  fileName?: string
  /** Estimated bytes of the image */
  estimatedBytes: number
}

// ============================================================================
// Image Detection Helpers
// ============================================================================

/**
 * Check if a part is an image or contains image data
 */
function isImagePart(part: unknown): boolean {
  if (!part || typeof part !== 'object') return false
  
  const p = part as Record<string, unknown>
  
  // Direct image type
  if (p.type === 'image') return true
  
  // File attachment with image mime type
  if (p.type === 'file') {
    const mimeType = (p.mimeType as string) ?? ''
    if (mimeType.startsWith('image/')) return true
    
    // Check file extension
    const name = (p.name as string) ?? (p.fileName as string) ?? ''
    if (/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico)$/i.test(name)) return true
  }
  
  // Check for base64 data URL
  if (typeof p.data === 'string' && p.data.startsWith('data:image/')) return true
  if (typeof p.url === 'string' && p.url.startsWith('data:image/')) return true
  if (typeof p.content === 'string' && p.content.startsWith('data:image/')) return true
  
  return false
}

/**
 * Get image info from a part
 */
function getImageInfo(
  messageId: string,
  partIndex: number,
  part: unknown
): ImageInfo | null {
  if (!isImagePart(part)) return null
  
  const p = part as Record<string, unknown>
  
  // Estimate bytes from base64 data if present
  let estimatedBytes = AVG_IMAGE_BYTES
  const data = (p.data as string) ?? (p.url as string) ?? (p.content as string) ?? ''
  if (data.startsWith('data:image/')) {
    // Base64 is ~4/3 the size of the original
    const base64Part = data.split(',')[1] ?? ''
    estimatedBytes = Math.floor(base64Part.length * 0.75)
  }
  
  return {
    messageId,
    partIndex,
    partType: p.type === 'image' ? 'image' : p.type === 'file' ? 'file' : 'attachment',
    fileName: (p.name as string) ?? (p.fileName as string) ?? undefined,
    estimatedBytes,
  }
}

/**
 * Find all images in messages
 */
function findAllImages(messages: ChatMessageLike[]): ImageInfo[] {
  const images: ImageInfo[] = []
  
  for (const message of messages) {
    for (let i = 0; i < (message.parts ?? []).length; i++) {
      const part = message.parts![i]
      const info = getImageInfo(message.id, i, part)
      if (info) {
        images.push(info)
      }
    }
    
    // Also check metadata for image attachments
    const imageAttachments = (message.metadata as Record<string, unknown>)?.imageAttachments as unknown[]
    if (Array.isArray(imageAttachments)) {
      for (let i = 0; i < imageAttachments.length; i++) {
        const attachment = imageAttachments[i] as Record<string, unknown>
        images.push({
          messageId: message.id,
          partIndex: -1 - i, // Negative index for metadata attachments
          partType: 'attachment',
          fileName: (attachment.originalName as string) ?? (attachment.relativePath as string),
          estimatedBytes: AVG_IMAGE_BYTES,
        })
      }
    }
  }
  
  return images
}

// ============================================================================
// Placeholder Creation
// ============================================================================

/**
 * Create a placeholder for a stripped image
 */
function createPlaceholder(
  imageInfo: ImageInfo,
  placeholderText: string
): { type: 'text'; text: string } {
  let text = placeholderText
  if (imageInfo.fileName) {
    text = `[Image: ${imageInfo.fileName} - removed to save context]`
  }
  return { type: 'text', text }
}

// ============================================================================
// Image Stripper Service
// ============================================================================

class ImageStripperImpl {
  private config: ImageStrippingConfig

  constructor(config: ImageStrippingConfig = DEFAULT_IMAGE_STRIPPING_CONFIG) {
    this.config = config
  }

  /**
   * Strip images from older messages
   * Returns a new messages array with images replaced by placeholders
   */
  stripImages(messages: ChatMessageLike[]): {
    messages: ChatMessageLike[]
    result: ImageStrippingResult
  } {
    if (messages.length === 0) {
      return {
        messages,
        result: {
          strippedCount: 0,
          bytesRecovered: 0,
          tokensRecovered: 0,
          modifiedMessageIds: [],
        },
      }
    }
    
    // Find all images
    const allImages = findAllImages(messages)
    
    if (allImages.length === 0) {
      return {
        messages,
        result: {
          strippedCount: 0,
          bytesRecovered: 0,
          tokensRecovered: 0,
          modifiedMessageIds: [],
        },
      }
    }
    
    // Determine which images to keep (most recent ones)
    const messagesToKeep = Math.max(0, messages.length - this.config.stripAfterMessageCount)
    const recentMessageIds = new Set(
      messages.slice(messagesToKeep).map(m => m.id)
    )
    
    // Keep recent images regardless of message position
    const sortedImages = [...allImages]
    const recentImageCount = sortedImages.filter(
      img => recentMessageIds.has(img.messageId)
    ).length
    
    // If we have enough recent images, keep only those
    // Otherwise, keep the last N images overall
    let imagesToKeep: Set<string>
    if (recentImageCount >= this.config.keepRecentImages) {
      imagesToKeep = recentMessageIds
    } else {
      // Keep the last N images by message order
      const lastNImages = sortedImages.slice(-this.config.keepRecentImages)
      imagesToKeep = new Set(lastNImages.map(img => img.messageId))
    }
    
    // Find images to strip
    const imagesToStrip = allImages.filter(
      img => !imagesToKeep.has(img.messageId)
    )
    
    if (imagesToStrip.length === 0) {
      return {
        messages,
        result: {
          strippedCount: 0,
          bytesRecovered: 0,
          tokensRecovered: 0,
          modifiedMessageIds: [],
        },
      }
    }
    
    // Group images by message ID for efficient processing
    const stripByMessage = new Map<string, ImageInfo[]>()
    for (const img of imagesToStrip) {
      const existing = stripByMessage.get(img.messageId) ?? []
      existing.push(img)
      stripByMessage.set(img.messageId, existing)
    }
    
    // Create new messages array with stripped images
    let bytesRecovered = 0
    let tokensRecovered = 0
    const modifiedMessageIds: string[] = []
    
    const newMessages = messages.map(message => {
      const toStrip = stripByMessage.get(message.id)
      if (!toStrip || toStrip.length === 0) {
        return message
      }
      
      modifiedMessageIds.push(message.id)
      
      // Track original image count
      const originalImageCount = (message.parts ?? []).filter(p => isImagePart(p)).length
      
      // Create new parts array with images replaced
      const partIndicesToStrip = new Set(toStrip.filter(i => i.partIndex >= 0).map(i => i.partIndex))
      const newParts = (message.parts ?? []).map((part, index) => {
        if (partIndicesToStrip.has(index)) {
          const imageInfo = toStrip.find(i => i.partIndex === index)!
          bytesRecovered += imageInfo.estimatedBytes
          tokensRecovered += TOKENS_PER_IMAGE
          return createPlaceholder(imageInfo, this.config.placeholderText)
        }
        return part
      })
      
      // Handle metadata image attachments
      let newMetadata = message.metadata
      const metaAttachments = toStrip.filter(i => i.partIndex < 0)
      if (metaAttachments.length > 0 && message.metadata?.imageAttachments) {
        // Remove stripped attachments from metadata
        const attachmentIndicesToRemove = new Set(
          metaAttachments.map(i => -1 - i.partIndex)
        )
        const newAttachments = (message.metadata.imageAttachments as unknown[]).filter(
          (_, idx) => !attachmentIndicesToRemove.has(idx)
        )
        
        // Add placeholder for stripped attachments
        for (const att of metaAttachments) {
          bytesRecovered += att.estimatedBytes
          tokensRecovered += TOKENS_PER_IMAGE
          newParts.push(createPlaceholder(att, this.config.placeholderText))
        }
        
        // Update metadata
        const extendedMeta: ContextMessageMetadata = {
          imagesStripped: true,
          originalImageCount,
        }
        
        newMetadata = {
          ...message.metadata,
          imageAttachments: newAttachments.length > 0 ? newAttachments : undefined,
          ...extendedMeta,
        }
      } else if (partIndicesToStrip.size > 0) {
        // Mark as stripped in metadata
        const extendedMeta: ContextMessageMetadata = {
          imagesStripped: true,
          originalImageCount,
        }
        newMetadata = {
          ...message.metadata,
          ...extendedMeta,
        }
      }
      
      return {
        ...message,
        parts: newParts,
        metadata: newMetadata,
      }
    })
    
    return {
      messages: newMessages,
      result: {
        strippedCount: imagesToStrip.length,
        bytesRecovered,
        tokensRecovered,
        modifiedMessageIds,
      },
    }
  }

  /**
   * Check if any images should be stripped
   */
  shouldStripImages(messages: ChatMessageLike[]): boolean {
    if (messages.length <= this.config.stripAfterMessageCount) {
      return false
    }
    
    // Check for images in older messages
    const olderMessages = messages.slice(0, -this.config.stripAfterMessageCount)
    for (const message of olderMessages) {
      for (const part of message.parts ?? []) {
        if (isImagePart(part)) return true
      }
      if ((message.metadata as Record<string, unknown>)?.imageAttachments) return true
    }
    
    return false
  }

  /**
   * Count images in messages
   */
  countImages(messages: ChatMessageLike[]): number {
    return findAllImages(messages).length
  }

  /**
   * Estimate savings from stripping images
   */
  estimateSavings(messages: ChatMessageLike[]): {
    imagesWouldStrip: number
    bytesWouldRecover: number
    tokensWouldRecover: number
  } {
    if (!this.shouldStripImages(messages)) {
      return {
        imagesWouldStrip: 0,
        bytesWouldRecover: 0,
        tokensWouldRecover: 0,
      }
    }
    
    const allImages = findAllImages(messages)
    const messagesToKeep = Math.max(0, messages.length - this.config.stripAfterMessageCount)
    const recentMessageIds = new Set(messages.slice(messagesToKeep).map(m => m.id))
    
    const imagesToStrip = allImages.filter(img => !recentMessageIds.has(img.messageId))
    
    return {
      imagesWouldStrip: imagesToStrip.length,
      bytesWouldRecover: imagesToStrip.reduce((sum, img) => sum + img.estimatedBytes, 0),
      tokensWouldRecover: imagesToStrip.length * TOKENS_PER_IMAGE,
    }
  }

  /**
   * Update configuration
   */
  setConfig(config: Partial<ImageStrippingConfig>): void {
    this.config = { ...this.config, ...config }
  }

  /**
   * Get current configuration
   */
  getConfig(): ImageStrippingConfig {
    return { ...this.config }
  }
}

// ============================================================================
// Singleton Export
// ============================================================================

export const ImageStripper = new ImageStripperImpl()

// Export class for testing
export { ImageStripperImpl }

// Export helpers for testing
export { isImagePart, findAllImages, getImageInfo }
