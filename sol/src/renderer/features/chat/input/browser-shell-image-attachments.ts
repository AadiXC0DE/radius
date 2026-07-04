import * as React from 'react'

import type { ChatAttachment, ChatAttachmentSource, ChatMessage } from '@inspector/contracts'
import type {
  ChatInputAttachmentItem,
  ChatInputAttachmentsFeature,
} from '@inspector/chat-ui'
import {
  ACCEPTED_BROWSER_SHELL_ATTACHMENT_TYPES,
  classifyChatAttachmentKind,
  describeAttachmentKind,
  isImageAttachmentKind,
  isSupportedBrowserShellAttachment,
} from '@shared/chat/attachment-kinds'

import { randomId } from '../../../shared/lib/random-id.ts'

const DB_NAME = 'browser-shell-chat-images'
const DB_VERSION = 1
const STORE_NAME = 'attachments'

const IMAGE_MIME_PATTERN = /^image\//i
const IMAGE_EXTENSION_PATTERN = /\.(apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/i
const PASTED_TEXT_ATTACHMENT_NAME = 'pasted-text.txt'
const PASTED_TEXT_ATTACHMENT_TITLE_CHARS = 30

export const PASTED_TEXT_ATTACHMENT_MIN_CHARS = 2000
export const PASTED_TEXT_ATTACHMENT_MIN_LINES = 30

export { ACCEPTED_BROWSER_SHELL_ATTACHMENT_TYPES }
export const ACCEPTED_BROWSER_SHELL_IMAGE_TYPES = [
  'image/apng',
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/svg+xml',
  'image/webp',
  '.apng',
  '.avif',
  '.bmp',
  '.gif',
  '.ico',
  '.jpeg',
  '.jpg',
  '.png',
  '.svg',
  '.webp',
].join(',')

export type BrowserShellImageAttachmentMetadata = ChatAttachment & {
  id: string
  originalName: string
  mimeType: string
  size: number
  createdAt: number
}

type StoredImageAttachment = {
  id: string
  metadata: BrowserShellImageAttachmentMetadata
  blob: Blob
}

export type BrowserShellImageAttachment = {
  id: string
  file?: File
  previewUrl?: string
  displayTitle?: string
  metadata: BrowserShellImageAttachmentMetadata
  status: 'pending' | 'ready' | 'error'
}

function debugImageAttachments(message: string, details?: Record<string, unknown>): void {
  console.debug(`[browser-shell:image-attachments] ${message}`, details ?? '')
}

// #region DEBUG
const CHAT_IMAGE_PASTE_DEBUG_ENDPOINT = 'http://127.0.0.1:48743/chat-image-paste'
let chatImagePasteDebugSeq = 0
let chatImagePasteDebugNextEventId = 0
const chatImagePasteDebugEventIds = new WeakMap<Event, number>()

function getChatImagePasteDebugEventId(event: Event): number {
  const existing = chatImagePasteDebugEventIds.get(event)
  if (existing !== undefined) return existing
  const next = ++chatImagePasteDebugNextEventId
  chatImagePasteDebugEventIds.set(event, next)
  return next
}

function summarizeDebugFile(file: File | null, index?: number): Record<string, unknown> | null {
  if (!file) return null
  return {
    ...(index === undefined ? {} : { index }),
    name: file.name,
    type: file.type,
    size: file.size,
    lastModified: file.lastModified,
    key: `${file.name}:${file.size}:${file.lastModified}:${file.type}`,
  }
}

function summarizeDebugTarget(target: EventTarget | null): Record<string, unknown> | null {
  const elementCtor = typeof Element === 'undefined' ? null : Element
  if (!target || !elementCtor || !(target instanceof elementCtor)) {
    return target ? { kind: Object.prototype.toString.call(target) } : null
  }

  return {
    tagName: target.tagName,
    id: target.id || null,
    className: typeof target.className === 'string' ? target.className.slice(0, 200) : null,
    inChatInputShell: Boolean(target.closest('[data-chat-input-shell]')),
    inChatInputDropZone: Boolean(target.closest('[data-chat-input-drop-zone]')),
    inProseMirror: Boolean(target.closest('.ProseMirror')),
  }
}

function summarizeDebugDataTransferItem(item: DataTransferItem, index: number): Record<string, unknown> {
  let file: Record<string, unknown> | null = null
  let fileError: string | null = null
  try {
    file = item.kind === 'file' ? summarizeDebugFile(item.getAsFile()) : null
  } catch (error) {
    fileError = error instanceof Error ? error.message : String(error)
  }

  return {
    index,
    kind: item.kind,
    type: item.type,
    file,
    ...(fileError ? { fileError } : {}),
  }
}

function summarizeDebugDataTransfer(dataTransfer: DataTransfer | null): Record<string, unknown> {
  if (!dataTransfer) return { hasDataTransfer: false }
  return {
    hasDataTransfer: true,
    types: Array.from(dataTransfer.types ?? []),
    itemCount: dataTransfer.items?.length ?? 0,
    fileCount: dataTransfer.files?.length ?? 0,
    files: Array.from(dataTransfer.files ?? []).map((file, index) => summarizeDebugFile(file, index)),
    items: Array.from(dataTransfer.items ?? []).map((item, index) => summarizeDebugDataTransferItem(item, index)),
  }
}

function summarizeDebugFileKeyGroups(files: readonly File[]): Array<Record<string, unknown>> {
  const groups = new Map<string, File[]>()
  for (const file of files) {
    const key = `${file.name}:${file.size}:${file.lastModified}:${file.type}`
    const group = groups.get(key)
    if (group) {
      group.push(file)
    } else {
      groups.set(key, [file])
    }
  }
  return Array.from(groups.entries()).map(([key, group]) => ({
    key,
    count: group.length,
    files: group.map((file, index) => summarizeDebugFile(file, index)),
  }))
}

function logChatImagePasteDebug(
  hypothesis: 'H1' | 'H2' | 'H3',
  stage: string,
  data: Record<string, unknown> = {},
): void {
  const payload = {
    message: `[DEBUG ${hypothesis}] ${stage}`,
    hypothesis,
    stage,
    seq: ++chatImagePasteDebugSeq,
    href: typeof window === 'undefined' ? null : window.location.href,
    time: typeof performance === 'undefined' ? Date.now() : performance.now(),
    wallTime: new Date().toISOString(),
    data,
  }

  void fetch(CHAT_IMAGE_PASTE_DEBUG_ENDPOINT, {
    body: JSON.stringify(payload),
    headers: { 'content-type': 'application/json' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined)
}
// #endregion DEBUG

function describeDataTransfer(dataTransfer: DataTransfer | null): Record<string, unknown> {
  if (!dataTransfer) return { hasDataTransfer: false }
  return {
    hasDataTransfer: true,
    types: Array.from(dataTransfer.types ?? []),
    itemCount: dataTransfer.items?.length ?? 0,
    fileCount: dataTransfer.files?.length ?? 0,
    items: Array.from(dataTransfer.items ?? []).map((item) => ({
      kind: item.kind,
      type: item.type,
    })),
    files: Array.from(dataTransfer.files ?? []).map((file) => ({
      name: file.name,
      type: file.type,
      size: file.size,
    })),
  }
}

function containsFiles(dataTransfer: DataTransfer | null): boolean {
  if (!dataTransfer) return false
  if (Array.from(dataTransfer.types ?? []).includes('Files')) return true
  if ((dataTransfer.items?.length ?? 0) > 0) {
    return Array.from(dataTransfer.items).some((item) => item.kind === 'file')
  }
  return (dataTransfer.files?.length ?? 0) > 0
}

function isDragEventInsideCurrentTarget(event: React.DragEvent<HTMLElement>): boolean {
  const rect = event.currentTarget.getBoundingClientRect()
  return (
    event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom
  )
}

function createAttachmentId(): string {
  return randomId('att')
}

export function isSupportedImageFile(file: File): boolean {
  if (file.type && IMAGE_MIME_PATTERN.test(file.type)) {
    return true
  }
  return IMAGE_EXTENSION_PATTERN.test(file.name)
}

export function isSupportedAttachmentFile(file: File): boolean {
  return isSupportedBrowserShellAttachment({
    originalName: file.name,
    mimeType: file.type,
  })
}

export function shouldAttachPastedTextAsFile(text: string): boolean {
  const normalized = text.replace(/\r\n?/g, '\n')
  const trimmed = normalized.trim()
  if (!trimmed) return false
  return trimmed.length >= PASTED_TEXT_ATTACHMENT_MIN_CHARS
    || normalized.split('\n').length >= PASTED_TEXT_ATTACHMENT_MIN_LINES
}

export function createPastedTextAttachmentFile(text: string, createdAt = Date.now()): File {
  return new File([text.replace(/\r\n?/g, '\n')], PASTED_TEXT_ATTACHMENT_NAME, {
    type: 'text/plain',
    lastModified: createdAt,
  })
}

export function createPastedTextAttachmentTitle(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\s+/g, ' ').trim()
  if (!normalized) return PASTED_TEXT_ATTACHMENT_NAME
  if (normalized.length <= PASTED_TEXT_ATTACHMENT_TITLE_CHARS) return normalized
  return `${normalized.slice(0, PASTED_TEXT_ATTACHMENT_TITLE_CHARS).trimEnd()}...`
}

export function createImageAttachmentMetadata(
  file: File,
  source: ChatAttachmentSource = 'drop',
): BrowserShellImageAttachmentMetadata {
  const attachmentKind = classifyChatAttachmentKind({
    originalName: file.name,
    mimeType: file.type,
  })
  return {
    id: createAttachmentId(),
    attachmentKind,
    source,
    originalName: file.name || 'image',
    mimeType: file.type || 'application/octet-stream',
    size: file.size,
    createdAt: Date.now(),
  }
}

export function stripTransientAttachmentData(attachments: ChatAttachment[]): ChatAttachment[] {
  return attachments.map(({ dataUrl: _dataUrl, ...attachment }) => attachment)
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null

  const mimeType = match[1] || 'application/octet-stream'
  const binary = atob(match[2] ?? '')
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return new Blob([bytes], { type: mimeType })
}

function fileExactDedupeKey(file: File): string {
  return `${file.name}:${file.size}:${file.lastModified}:${file.type}`
}

function fileClipboardMirrorKey(file: File): string {
  return `${file.name}:${file.size}:${file.type}`
}

export function getSupportedImageFilesFromDataTransfer(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return []
  const files = new Map<string, File>()
  const clipboardMirrorKeys = new Set<string>()

  for (const file of Array.from(dataTransfer.files ?? [])) {
    if (!isSupportedAttachmentFile(file)) continue
    files.set(fileExactDedupeKey(file), file)
    clipboardMirrorKeys.add(fileClipboardMirrorKey(file))
  }

  for (const item of Array.from(dataTransfer.items ?? [])) {
    if (item.kind !== 'file') continue
    const file = item.getAsFile()
    if (!file || !isSupportedAttachmentFile(file)) continue
    const mirrorKey = fileClipboardMirrorKey(file)
    if (clipboardMirrorKeys.has(mirrorKey)) continue
    files.set(fileExactDedupeKey(file), file)
    clipboardMirrorKeys.add(mirrorKey)
  }

  return Array.from(files.values())
}

function getIndexedDB(): IDBFactory {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available in this browser-shell renderer')
  }
  return indexedDB
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = getIndexedDB().open(DB_NAME, DB_VERSION)

    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
    }

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Failed to open image attachment database'))
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode)
    const request = run(transaction.objectStore(STORE_NAME))

    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('Image attachment database request failed'))
    transaction.oncomplete = () => db.close()
    transaction.onerror = () => {
      db.close()
      reject(transaction.error ?? new Error('Image attachment database transaction failed'))
    }
  })
}

export async function storeImageAttachment(file: File, metadata: BrowserShellImageAttachmentMetadata): Promise<void> {
  await withStore('readwrite', (store) => store.put({ id: metadata.id, metadata, blob: file }))
}

async function persistImageAttachmentDataUrl(attachment: ChatAttachment): Promise<ChatAttachment> {
  if (!attachment.dataUrl) return attachment

  const blob = dataUrlToBlob(attachment.dataUrl)
  if (!blob) return attachment

  const id = attachment.id ?? createAttachmentId()
  const originalName = attachment.originalName || 'image'
  const mimeType = attachment.mimeType || blob.type || 'application/octet-stream'
  const size = attachment.size ?? blob.size
  const createdAt = attachment.createdAt ?? Date.now()
  const metadata: BrowserShellImageAttachmentMetadata = {
    id,
    absolutePath: attachment.absolutePath,
    relativePath: attachment.relativePath,
    originalName,
    mimeType,
    size,
    createdAt,
  }
  const file = new File([blob], originalName, { type: mimeType, lastModified: createdAt })

  await storeImageAttachment(file, metadata)
  return { ...attachment, id, originalName, mimeType, size, createdAt }
}

export async function persistImageAttachmentDataUrls(
  attachments: readonly ChatAttachment[],
): Promise<ChatAttachment[]> {
  return Promise.all(
    attachments.map(async (attachment) => {
      try {
        return await persistImageAttachmentDataUrl(attachment)
      } catch (error) {
        debugImageAttachments('failed to persist image attachment data URL', {
          id: attachment.id ?? null,
          name: attachment.originalName,
          error: error instanceof Error ? error.message : String(error),
        })
        return attachment
      }
    }),
  )
}

export async function getStoredImageAttachment(id: string): Promise<StoredImageAttachment | null> {
  const record = await withStore<StoredImageAttachment | undefined>('readonly', (store) => store.get(id))
  return record ?? null
}

async function deleteStoredImageAttachment(id: string): Promise<void> {
  await withStore('readwrite', (store) => store.delete(id))
}

export async function blobToDataUrl(blob: Blob, fallbackMimeType = 'application/octet-stream'): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result)
          return
        }
        reject(new Error('Failed to read image attachment as a data URL'))
      }
      reader.onerror = () => reject(reader.error ?? new Error('Failed to read image attachment'))
      reader.readAsDataURL(blob)
    })
  }

  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize)
    binary += String.fromCharCode(...chunk)
  }

  const mimeType = blob.type || fallbackMimeType
  return `data:${mimeType};base64,${btoa(binary)}`
}

export async function getStoredImageAttachmentDataUrl(id: string): Promise<string | null> {
  const record = await getStoredImageAttachment(id)
  if (!record) return null
  return blobToDataUrl(record.blob, record.metadata.mimeType)
}

/**
 * Resolve composer attachments into send-ready `ChatAttachment`s (metadata +
 * inline data URL). Read from the live `File` instead of waiting on the
 * IndexedDB preview cache so a pending cache write never blocks typed text.
 */
export async function materializeImageAttachmentsForSend(
  imageAttachments: BrowserShellImageAttachment[],
): Promise<ChatAttachment[]> {
  const attachments = await Promise.all(
    imageAttachments.map(async (attachment) => {
      if (!attachment.file) return attachment.metadata
      const dataUrl = await blobToDataUrl(attachment.file, attachment.metadata.mimeType)
        .catch((error) => {
          debugImageAttachments('failed to materialize attachment for send', {
            id: attachment.id,
            name: attachment.metadata.originalName,
            error: error instanceof Error ? error.message : String(error),
          })
          return null
        })
      if (!dataUrl) return null
      if (typeof indexedDB !== 'undefined') {
        await storeImageAttachment(attachment.file, attachment.metadata).catch((error) => {
          debugImageAttachments('failed to store image attachment during send materialization', {
            id: attachment.id,
            name: attachment.metadata.originalName,
            error: error instanceof Error ? error.message : String(error),
          })
        })
      }
      return { ...attachment.metadata, dataUrl }
    }),
  )
  return attachments.filter((attachment): attachment is NonNullable<typeof attachment> => Boolean(attachment))
}

export async function materializeReadyImageAttachments(
  readyAttachments: BrowserShellImageAttachment[],
): Promise<ChatAttachment[]> {
  return materializeImageAttachmentsForSend(readyAttachments)
}

async function restoreImageAttachment(
  attachment: ChatAttachment,
): Promise<BrowserShellImageAttachment | null> {
  const record = attachment.id
    ? await getStoredImageAttachment(attachment.id).catch(() => null)
    : null
  const blob = record?.blob ?? (attachment.dataUrl ? dataUrlToBlob(attachment.dataUrl) : null)
  if (!blob && !attachment.absolutePath && !attachment.materializedPath) return null

  const id = attachment.id ?? record?.metadata.id ?? createAttachmentId()
  const originalName = attachment.originalName || record?.metadata.originalName || 'attachment'
  const mimeType =
    attachment.mimeType
    || record?.metadata.mimeType
    || blob?.type
    || 'application/octet-stream'
  const size = attachment.size ?? record?.metadata.size ?? blob?.size ?? 0
  const createdAt = attachment.createdAt ?? record?.metadata.createdAt ?? Date.now()
  const metadata: BrowserShellImageAttachmentMetadata = {
    ...record?.metadata,
    ...attachment,
    id,
    attachmentKind: classifyChatAttachmentKind({
      originalName,
      mimeType,
      attachmentKind: attachment.attachmentKind ?? record?.metadata.attachmentKind,
    }),
    originalName,
    mimeType,
    size,
    createdAt,
  }
  const file = blob
    ? new File([blob], originalName, { type: mimeType, lastModified: createdAt })
    : undefined
  const previewUrl = file && isImageAttachmentKind(metadata.attachmentKind, metadata.mimeType)
    ? URL.createObjectURL(file)
    : undefined
  const displayTitle = blob && metadata.source === 'paste' && metadata.attachmentKind === 'text'
    ? createPastedTextAttachmentTitle(await blob.slice(0, 2048).text())
    : undefined

  return {
    id,
    ...(file ? { file } : {}),
    ...(previewUrl ? { previewUrl } : {}),
    ...(displayTitle ? { displayTitle } : {}),
    metadata,
    status: 'ready',
  }
}

export function useBrowserShellImageAttachments() {
  const latestAttachmentsRef = React.useRef<BrowserShellImageAttachment[]>([])
  const dragDepthRef = React.useRef(0)
  const [attachments, setAttachments] = React.useState<BrowserShellImageAttachment[]>([])
  const [isDragOver, setIsDragOver] = React.useState(false)

  React.useEffect(() => {
    latestAttachmentsRef.current = attachments
  }, [attachments])

  React.useEffect(() => {
    return () => {
      latestAttachmentsRef.current.forEach((attachment) => {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      })
    }
  }, [])

  const addFiles = React.useCallback((
    files: Iterable<File>,
    source: ChatAttachmentSource = 'drop',
    getDisplayTitle?: (file: File) => string | undefined,
  ) => {
    const acceptedFiles = Array.from(files).filter(isSupportedAttachmentFile)
    // #region DEBUG
    if (source === 'paste') {
      logChatImagePasteDebug('H3', 'addFiles received pasted files', {
        acceptedCount: acceptedFiles.length,
        acceptedFiles: acceptedFiles.map((file, index) => summarizeDebugFile(file, index)),
        keyGroups: summarizeDebugFileKeyGroups(acceptedFiles),
      })
    }
    // #endregion DEBUG
    if (acceptedFiles.length === 0) {
      debugImageAttachments('addFiles ignored unsupported files')
      return
    }

    debugImageAttachments('adding files', {
      count: acceptedFiles.length,
      files: acceptedFiles.map((file) => ({ name: file.name, type: file.type, size: file.size })),
    })

    const nextAttachments = acceptedFiles.map((file) => {
      const metadata = createImageAttachmentMetadata(file, source)
      const previewUrl = isImageAttachmentKind(metadata.attachmentKind, metadata.mimeType)
        ? URL.createObjectURL(file)
        : undefined
      const displayTitle = getDisplayTitle?.(file)
      return {
        id: metadata.id,
        file,
        ...(previewUrl ? { previewUrl } : {}),
        ...(displayTitle ? { displayTitle } : {}),
        metadata,
        status: 'pending' as const,
      }
    })

    setAttachments((current) => {
      const next = [...current, ...nextAttachments]
      // #region DEBUG
      if (source === 'paste') {
        logChatImagePasteDebug('H3', 'setAttachments appended pasted attachments', {
          previousCount: current.length,
          appendedCount: nextAttachments.length,
          nextCount: next.length,
          appendedAttachments: nextAttachments.map((attachment) => ({
            id: attachment.id,
            originalName: attachment.metadata.originalName,
            mimeType: attachment.metadata.mimeType,
            size: attachment.metadata.size,
            status: attachment.status,
          })),
        })
      }
      // #endregion DEBUG
      return next
    })

    nextAttachments.forEach((attachment) => {
      if (!attachment.file) return
      storeImageAttachment(attachment.file, attachment.metadata)
        .then(() => {
          debugImageAttachments('stored attachment', {
            id: attachment.id,
            name: attachment.metadata.originalName,
            mimeType: attachment.metadata.mimeType,
            size: attachment.metadata.size,
          })
          setAttachments((current) => {
            if (!current.some((item) => item.id === attachment.id)) {
              void deleteStoredImageAttachment(attachment.id)
              return current
            }
            return current.map((item) =>
              item.id === attachment.id ? { ...item, status: 'ready' } : item,
            )
          })
        })
        .catch((error) => {
          debugImageAttachments('failed to store attachment', {
            id: attachment.id,
            name: attachment.metadata.originalName,
            error: error instanceof Error ? error.message : String(error),
          })
          setAttachments((current) =>
            current.map((item) =>
              item.id === attachment.id ? { ...item, status: 'error' } : item,
            ),
          )
        })
    })
  }, [])

  const addPastedText = React.useCallback((text: string): boolean => {
    if (!shouldAttachPastedTextAsFile(text)) return false
    const file = createPastedTextAttachmentFile(text)
    debugImageAttachments('long text paste accepted', {
      name: file.name,
      size: file.size,
    })
    addFiles([file], 'paste', () => createPastedTextAttachmentTitle(text))
    return true
  }, [addFiles])

  const readAttachmentText = React.useCallback(async (id: string): Promise<string | null> => {
    const attachment = latestAttachmentsRef.current.find((item) => item.id === id)
    if (!attachment) return null
    const kind = attachment.metadata.attachmentKind
    const mimeType = attachment.metadata.mimeType
    if (kind !== 'text' && kind !== 'code' && kind !== 'log' && kind !== 'data' && !mimeType?.startsWith('text/')) {
      return null
    }
    if (attachment.file) {
      return attachment.file.text()
    }
    const record = await getStoredImageAttachment(id).catch(() => null)
    return record?.blob.text() ?? null
  }, [])

  const removeAttachment = React.useCallback((id: string) => {
    setAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id)
      if (!removed) return current
      debugImageAttachments('removing attachment', {
        id,
        name: removed.metadata.originalName,
      })
      if (removed.previewUrl) URL.revokeObjectURL(removed.previewUrl)
      void deleteStoredImageAttachment(id)
      return current.filter((attachment) => attachment.id !== id)
    })
  }, [])

  const clearAttachments = React.useCallback(() => {
    setAttachments((current) => {
      if (current.length > 0) {
        debugImageAttachments('clearing composer attachments', { count: current.length })
      }
      current.forEach((attachment) => {
        if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
      })
      return []
    })
  }, [])

  const restoreAttachments = React.useCallback(async (imageAttachments: ChatAttachment[]) => {
    const restoredAttachments = (
      await Promise.all(imageAttachments.map((attachment) => restoreImageAttachment(attachment)))
    ).filter((attachment): attachment is BrowserShellImageAttachment => Boolean(attachment))

    if (restoredAttachments.length === 0) return

    setAttachments((current) => {
      const existingIds = new Set(current.map((attachment) => attachment.id))
      const uniqueAttachments: BrowserShellImageAttachment[] = []
      for (const attachment of restoredAttachments) {
        if (existingIds.has(attachment.id)) {
          if (attachment.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
          continue
        }
        uniqueAttachments.push(attachment)
      }

      if (uniqueAttachments.length === 0) return current
      debugImageAttachments('restored composer attachments', {
        count: uniqueAttachments.length,
        ids: uniqueAttachments.map((attachment) => attachment.id),
      })
      return [...current, ...uniqueAttachments]
    })
  }, [])

  const containsSupportedFiles = React.useCallback((dataTransfer: DataTransfer | null) => {
    if (!dataTransfer) return false
    if (dataTransfer.items && dataTransfer.items.length > 0) {
      return Array.from(dataTransfer.items).some((item) => {
        if (item.kind !== 'file') return false
        if (item.type && IMAGE_MIME_PATTERN.test(item.type)) return true
        const file = item.getAsFile()
        return file ? isSupportedAttachmentFile(file) : false
      })
    }
    return getSupportedImageFilesFromDataTransfer(dataTransfer).length > 0
  }, [])

  const handleDragEnter = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!containsFiles(event.dataTransfer)) {
      debugImageAttachments('dragenter ignored', describeDataTransfer(event.dataTransfer))
      return
    }
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    dragDepthRef.current += 1
    setIsDragOver(true)
    debugImageAttachments('dragenter accepted', {
      depth: dragDepthRef.current,
      ...describeDataTransfer(event.dataTransfer),
    })
  }, [])

  const handleDragOver = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!containsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'copy'
    if (!isDragOver) setIsDragOver(true)
    debugImageAttachments('dragover accepted', {
      mayContainAttachment: containsSupportedFiles(event.dataTransfer),
      ...describeDataTransfer(event.dataTransfer),
    })
  }, [containsSupportedFiles, isDragOver])

  const handleDragLeave = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!containsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    if (isDragEventInsideCurrentTarget(event)) return
    dragDepthRef.current = 0
    setIsDragOver(false)
    debugImageAttachments('dragleave accepted', {
      depth: dragDepthRef.current,
      ...describeDataTransfer(event.dataTransfer),
    })
  }, [])

  const handleDrop = React.useCallback((event: React.DragEvent<HTMLDivElement>) => {
    if (!containsFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    const acceptedFiles = getSupportedImageFilesFromDataTransfer(event.dataTransfer)
    dragDepthRef.current = 0
    setIsDragOver(false)
    if (acceptedFiles.length === 0) {
      debugImageAttachments('drop ignored', describeDataTransfer(event.dataTransfer))
      return
    }
    debugImageAttachments('drop accepted', {
      acceptedCount: acceptedFiles.length,
      ...describeDataTransfer(event.dataTransfer),
    })
    addFiles(acceptedFiles)
  }, [addFiles])

  const handlePaste = React.useCallback((event: ClipboardEvent) => {
    // #region DEBUG
    const debugEventId = getChatImagePasteDebugEventId(event)
    logChatImagePasteDebug('H2', 'handlePaste invoked', {
      eventId: debugEventId,
      defaultPrevented: event.defaultPrevented,
      eventPhase: event.eventPhase,
      isTrusted: event.isTrusted,
      timeStamp: event.timeStamp,
      target: summarizeDebugTarget(event.target),
      clipboard: summarizeDebugDataTransfer(event.clipboardData),
    })
    // #endregion DEBUG
    const acceptedFiles = getSupportedImageFilesFromDataTransfer(event.clipboardData)
    // #region DEBUG
    logChatImagePasteDebug('H1', 'clipboard files extracted', {
      eventId: debugEventId,
      acceptedCount: acceptedFiles.length,
      acceptedFiles: acceptedFiles.map((file, index) => summarizeDebugFile(file, index)),
      keyGroups: summarizeDebugFileKeyGroups(acceptedFiles),
    })
    // #endregion DEBUG
    if (acceptedFiles.length === 0) return

    event.preventDefault()
    event.stopPropagation()
    // #region DEBUG
    logChatImagePasteDebug('H2', 'handlePaste accepted event', {
      eventId: debugEventId,
      defaultPrevented: event.defaultPrevented,
      acceptedCount: acceptedFiles.length,
    })
    // #endregion DEBUG
    debugImageAttachments('paste accepted', {
      acceptedCount: acceptedFiles.length,
      files: acceptedFiles.map((file) => ({ name: file.name, type: file.type, size: file.size })),
    })
    addFiles(acceptedFiles, 'paste')
  }, [addFiles])

  const readyAttachments = React.useMemo(
    () => attachments.filter((attachment) => attachment.status === 'ready'),
    [attachments],
  )
  const hasPendingAttachments = React.useMemo(
    () => attachments.some((attachment) => attachment.status === 'pending'),
    [attachments],
  )
  // #region DEBUG
  React.useEffect(() => {
    if (attachments.length === 0) return
    logChatImagePasteDebug('H3', 'attachment state changed', {
      count: attachments.length,
      attachments: attachments.map((attachment) => ({
        id: attachment.id,
        originalName: attachment.metadata.originalName,
        mimeType: attachment.metadata.mimeType,
        size: attachment.metadata.size,
        source: attachment.metadata.source,
        status: attachment.status,
      })),
    })
  }, [attachments])
  // #endregion DEBUG
  const attachmentItems = React.useMemo<ChatInputAttachmentItem[]>(
    () =>
      attachments.map((attachment) => {
        const isImage = isImageAttachmentKind(
          attachment.metadata.attachmentKind,
          attachment.metadata.mimeType,
        )
        const isPastedText = attachment.metadata.source === 'paste'
          && attachment.metadata.attachmentKind === 'text'
        return {
          id: attachment.id,
          kind: isImage ? 'image' as const : 'file' as const,
          previewUrl: attachment.previewUrl,
          alt: attachment.metadata.originalName,
          title: attachment.displayTitle ?? attachment.metadata.originalName,
          subtitle: isPastedText ? 'Pasted text' : describeAttachmentKind(attachment.metadata.attachmentKind),
          actionLabel: isPastedText ? 'Show in text field' : undefined,
          warningText:
            attachment.status === 'error'
              ? 'Attachment could not be stored. Remove it and try again.'
              : undefined,
        }
      }),
    [attachments],
  )

  return {
    attachments,
    attachmentItems,
    readyAttachments,
    hasAttachments: attachments.length > 0,
    hasPendingAttachments,
    hasErroredAttachments: attachments.some((attachment) => attachment.status === 'error'),
    isDragOver,
    addFiles,
    addPastedText,
    readAttachmentText,
    clearAttachments,
    restoreAttachments,
    removeAttachment,
    handleDragEnter,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handlePaste,
  }
}

interface BuildChatInputAttachmentFeatureOptions {
  enabled: boolean
  onOpen?: (id: string) => void
  imagePicker?: {
    icon: React.ReactNode
    onClick: () => void
    ariaLabel: string
    title?: string
  }
}

/**
 * Map the data-only `useBrowserShellImageAttachments` shape into the
 * UI-aware `ChatInputAttachmentsFeature` consumed by the shared
 * `<ChatInput>`. Returns `false` (rather than `undefined`) when image
 * attachments are disabled, matching the prop's discriminator.
 *
 * Pure builder so the chat surface can call it inline without an extra
 * `useMemo` wrapper. The picker callbacks are passed verbatim, so the
 * feature object's identity changes with `items` only.
 */
export function buildChatInputAttachmentFeature(
  attachments: ReturnType<typeof useBrowserShellImageAttachments>,
  options: BuildChatInputAttachmentFeatureOptions,
): ChatInputAttachmentsFeature | false {
  if (!options.enabled) return false
  return {
    items: attachments.attachmentItems,
    isDragOver: attachments.isDragOver,
    onRemove: attachments.removeAttachment,
    ...(options.onOpen ? { onOpen: options.onOpen } : {}),
    onDragEnter: attachments.handleDragEnter,
    onDragOver: attachments.handleDragOver,
    onDragLeave: attachments.handleDragLeave,
    onDrop: attachments.handleDrop,
    ...(options.imagePicker
      ? {
          imagePicker: {
            icon: options.imagePicker.icon,
            onClick: options.imagePicker.onClick,
            ariaLabel: options.imagePicker.ariaLabel,
            title: options.imagePicker.title,
          },
        }
      : {}),
  }
}

function collectMessageAttachmentIds(messages: ChatMessage[]): string[] {
  const ids = new Set<string>()
  for (const message of messages) {
    for (const attachment of message.metadata?.imageAttachments ?? []) {
      if (attachment.id) ids.add(attachment.id)
    }
  }
  return Array.from(ids).sort()
}

export function useBrowserShellMessageAttachmentPreviews(messages: ChatMessage[]): Map<string, string> {
  const [previewUrls, setPreviewUrls] = React.useState<Map<string, string>>(() => new Map())
  const previewUrlsRef = React.useRef(previewUrls)
  const attachmentKey = React.useMemo(() => collectMessageAttachmentIds(messages).join('|'), [messages])

  React.useEffect(() => {
    previewUrlsRef.current = previewUrls
  }, [previewUrls])

  React.useEffect(() => {
    let cancelled = false
    const ids = attachmentKey ? attachmentKey.split('|') : []

    Promise.all(
      ids.map(async (id) => {
        const record = await getStoredImageAttachment(id).catch(() => null)
        if (!record) return null
        return [id, URL.createObjectURL(record.blob)] as const
      }),
    ).then((entries) => {
      const next = new Map<string, string>()
      for (const entry of entries) {
        if (entry) next.set(entry[0], entry[1])
      }

      const previousUrls = Array.from(previewUrlsRef.current.values())
      if (cancelled) {
        Array.from(next.values()).forEach((url) => URL.revokeObjectURL(url))
        return
      }

      setPreviewUrls(next)
      previousUrls.forEach((url) => URL.revokeObjectURL(url))
    })

    return () => {
      cancelled = true
    }
  }, [attachmentKey])

  React.useEffect(() => {
    return () => {
      Array.from(previewUrlsRef.current.values()).forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  return previewUrls
}
