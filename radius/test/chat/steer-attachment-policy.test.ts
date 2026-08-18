import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChatAttachment } from '@inspector/contracts'

import {
  chatSteerBlockReason,
  isNativeSteerImageAttachment,
  nativeSteerImageAttachments,
} from '../../src/renderer/features/chat/host/chat-steer-policy.ts'

function attachment(overrides: Partial<ChatAttachment> = {}): ChatAttachment {
  return {
    id: overrides.id ?? 'attachment-1',
    originalName: overrides.originalName ?? 'image.png',
    mimeType: overrides.mimeType ?? 'image/png',
    attachmentKind: overrides.attachmentKind ?? 'image',
    dataUrl: overrides.dataUrl ?? 'data:image/png;base64,aW1hZ2U=',
    ...overrides,
  }
}

test('native steer policy accepts only materialized image attachments', () => {
  const image = attachment()
  assert.equal(isNativeSteerImageAttachment(image), true)
  assert.equal(chatSteerBlockReason({ attachments: [image], imageAttachments: [image] }), null)
  assert.deepEqual(nativeSteerImageAttachments({ attachments: [image], imageAttachments: [image] }), [image])

  assert.equal(isNativeSteerImageAttachment(attachment({ dataUrl: undefined })), false)
  assert.equal(isNativeSteerImageAttachment(attachment({
    originalName: 'notes.pdf',
    mimeType: 'application/pdf',
    attachmentKind: 'pdf',
    dataUrl: 'data:application/pdf;base64,cGRm',
  })), false)
})

test('files and explicit context block steering so the complete payload can queue', () => {
  const file = attachment({
    originalName: 'notes.txt',
    mimeType: 'text/plain',
    attachmentKind: 'text',
    dataUrl: 'data:text/plain;base64,aGVsbG8=',
  })
  assert.equal(chatSteerBlockReason({ attachments: [file] }), 'non-image attachments require a new turn')
  assert.equal(chatSteerBlockReason({ mentionContexts: [{}] }), 'mentions require a new turn')
  assert.equal(chatSteerBlockReason({ attachedPages: [{}] }), 'attached pages require a new turn')
  assert.equal(chatSteerBlockReason({ attachedChatPages: [{}] }), 'attached chats require a new turn')
  assert.equal(chatSteerBlockReason({ tabAttachments: [{}] }), 'attached tabs require a new turn')
})
