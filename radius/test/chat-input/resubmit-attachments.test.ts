import assert from 'node:assert/strict'
import test from 'node:test'

import type { ChatAttachment } from '@inspector/contracts'

import { resolveResubmitAttachments } from '../../src/renderer/internal-pages/chat/resubmit-attachments.ts'

const fileAttachment: ChatAttachment = {
  id: 'file-1',
  attachmentKind: 'text',
  originalName: 'notes.txt',
  mimeType: 'text/plain',
}

const imageAttachment: ChatAttachment = {
  id: 'image-1',
  attachmentKind: 'image',
  originalName: 'screenshot.png',
  mimeType: 'image/png',
}

test('resubmit attachments prefer the generic body collection', () => {
  assert.deepEqual(resolveResubmitAttachments({
    body: {
      model: 'test-model',
      attachments: [fileAttachment],
      imageAttachments: [imageAttachment],
    },
    metadata: {
      attachments: [imageAttachment],
    },
  }), [fileAttachment])
})

test('resubmit attachments retain legacy image-only payloads', () => {
  assert.deepEqual(resolveResubmitAttachments({
    body: {
      model: 'test-model',
      imageAttachments: [imageAttachment],
    },
  }), [imageAttachment])
})

test('resubmit attachments fall back to generic transcript metadata', () => {
  assert.deepEqual(resolveResubmitAttachments({
    body: {
      model: 'test-model',
    },
    metadata: {
      attachments: [fileAttachment],
      imageAttachments: [imageAttachment],
    },
  }), [fileAttachment])
})
