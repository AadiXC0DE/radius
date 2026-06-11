import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  buildChatInputAttachmentFeature,
  getSupportedImageFilesFromDataTransfer,
  isSupportedImageFile,
  stripTransientAttachmentData,
} from '../../src/renderer/features/chat/input/browser-shell-image-attachments.ts'

const repoRoot = join(import.meta.dirname, '../../..')

test('browser-shell image attachment helper filters supported image files', () => {
  assert.equal(isSupportedImageFile(new File(['x'], 'photo.png', { type: 'image/png' })), true)
  assert.equal(isSupportedImageFile(new File(['x'], 'vector.svg', { type: '' })), true)
  assert.equal(isSupportedImageFile(new File(['x'], 'notes.txt', { type: 'text/plain' })), false)
})

test('browser-shell image attachment helper extracts files from DataTransfer files and items', () => {
  const pngFile = new File(['x'], 'photo.png', { type: 'image/png' })
  const svgFile = new File(['x'], 'vector.svg', { type: '' })
  const textFile = new File(['x'], 'notes.txt', { type: 'text/plain' })
  const dataTransfer = {
    files: [pngFile, textFile],
    items: [
      { kind: 'file', type: '', getAsFile: () => svgFile },
      { kind: 'file', type: 'text/plain', getAsFile: () => textFile },
    ],
  } as unknown as DataTransfer

  assert.deepEqual(getSupportedImageFilesFromDataTransfer(dataTransfer), [pngFile, svgFile])
})

test('browser-shell image attachment helper strips transient data URLs', () => {
  assert.deepEqual(
    stripTransientAttachmentData([
      {
        id: 'img-1',
        originalName: 'photo.png',
        mimeType: 'image/png',
        dataUrl: 'data:image/png;base64,aGVsbG8=',
      },
    ]),
    [
      {
        id: 'img-1',
        originalName: 'photo.png',
        mimeType: 'image/png',
      },
    ],
  )
})

test('browser-shell image attachment feature forwards drag state to shared composer', () => {
  const handleDragEnter = () => {}
  const handleDragOver = () => {}
  const handleDragLeave = () => {}
  const handleDrop = () => {}
  const removeAttachment = () => {}

  const feature = buildChatInputAttachmentFeature(
    {
      attachmentItems: [],
      isDragOver: true,
      removeAttachment,
      handleDragEnter,
      handleDragOver,
      handleDragLeave,
      handleDrop,
    } as any,
    {
      enabled: true,
      imagePicker: {
        icon: null,
        onClick: () => {},
        ariaLabel: 'Add image',
      },
    },
  )

  if (!feature) assert.fail('expected enabled attachment feature')
  assert.equal(feature.isDragOver, true)
  assert.equal(feature.onDragEnter, handleDragEnter)
  assert.equal(feature.onDragOver, handleDragOver)
  assert.equal(feature.onDragLeave, handleDragLeave)
  assert.equal(feature.onDrop, handleDrop)
})

test('browser-shell image attachment picker stays enabled while streaming', () => {
  const feature = buildChatInputAttachmentFeature(
    {
      attachmentItems: [],
      isDragOver: false,
      removeAttachment: () => {},
      handleDragEnter: () => {},
      handleDragOver: () => {},
      handleDragLeave: () => {},
      handleDrop: () => {},
    } as any,
    {
      enabled: true,
      imagePicker: {
        icon: null,
        onClick: () => {},
        ariaLabel: 'Add image',
      },
    },
  )

  if (!feature) assert.fail('expected enabled attachment feature')
  assert.equal(feature.imagePicker?.disabled, undefined)
})

test('chat input file drag keeps the composer visible and uses the input border only', async () => {
  const inputSource = await readFile(join(repoRoot, 'packages/chat-ui/src/composer/ChatInput.tsx'), 'utf8')

  assert.match(inputSource, /data-chat-input-drop-active/)
  assert.match(inputSource, /isDragOver && 'border-\[rgb\(96_165_250\)\]/)
  assert.doesNotMatch(inputSource, /data-chat-input-drop-indicator/)
  assert.doesNotMatch(inputSource, /Drop files here to attach/)
  assert.doesNotMatch(inputSource, /Images will be attached to your message/)
  assert.doesNotMatch(inputSource, /dropContainerClasses/)
})

test('browser-shell edited user messages accept dragged image attachments', async () => {
  const [userMessageSource, stateSource, browserShellUserMessageSource] = await Promise.all([
    readFile(join(repoRoot, 'packages/chat-ui/src/UserMessage/UserMessage.tsx'), 'utf8'),
    readFile(join(repoRoot, 'packages/chat-ui/src/UserMessage/useUserMessageState.ts'), 'utf8'),
    readFile(join(repoRoot, 'sol/src/renderer/features/chat/components/browser-shell-user-message.tsx'), 'utf8'),
  ])

  assert.match(userMessageSource, /onDragEnter=\{isEditing \? handleDragEnter : undefined\}/)
  assert.match(userMessageSource, /isDragOver && 'border-\[rgb\(96_165_250\)\]'/)
  assert.doesNotMatch(userMessageSource, /bg-\[var\(--chat-browser-accent-soft\)\]/)
  assert.match(stateSource, /materializeAttachment/)
  assert.match(stateSource, /attachment\.absolutePath \?\? attachment\.originalName/)
  assert.match(browserShellUserMessageSource, /useBrowserShellImageAttachments/)
  assert.match(browserShellUserMessageSource, /attachmentsFeature=\{attachmentsFeature\}/)
  assert.match(browserShellUserMessageSource, /getStoredImageAttachmentDataUrl/)
  assert.match(browserShellUserMessageSource, /blobToDataUrl/)
  assert.match(browserShellUserMessageSource, /materializeBrowserShellUserMessageAttachment/)
})
