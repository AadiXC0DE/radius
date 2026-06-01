import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildChatInputAttachmentFeature,
  getSupportedImageFilesFromDataTransfer,
  isSupportedImageFile,
  stripTransientAttachmentData,
} from '../../src/renderer/features/chat/input/browser-shell-image-attachments.ts'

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
      isStreaming: false,
      imagePicker: {
        icon: null,
        onClick: () => {},
        ariaLabel: 'Add image',
      },
    },
  )

  assert.notEqual(feature, false)
  assert.equal(feature.isDragOver, true)
  assert.equal(feature.onDragEnter, handleDragEnter)
  assert.equal(feature.onDragOver, handleDragOver)
  assert.equal(feature.onDragLeave, handleDragLeave)
  assert.equal(feature.onDrop, handleDrop)
})
