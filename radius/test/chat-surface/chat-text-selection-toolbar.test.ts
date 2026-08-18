import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'

import {
  ChatTextSelectionToolbar,
  normalizeChatTextSelection,
  positionChatTextSelectionToolbar,
} from '../../src/renderer/features/chat/components/chat-text-selection-toolbar.tsx'
import {
  buildChatQuoteContext,
  enqueueChatSurfaceQuoteAttachment,
  mergeQuoteAttachmentsIntoFeature,
  resetChatSurfaceQuoteAttachmentsForTests,
  subscribeToChatSurfaceQuoteAttachments,
} from '../../src/renderer/features/chat/host/chat-surface-quote-attachments.ts'

test.afterEach(() => {
  resetChatSurfaceQuoteAttachmentsForTests()
})

test('chat selections are trimmed and bounded', () => {
  assert.equal(normalizeChatTextSelection('  selected text  '), 'selected text')
  assert.equal(normalizeChatTextSelection('x'.repeat(20_010)).length, 20_000)
})

test('selection toolbar prefers above the selection and stays in the viewport', () => {
  assert.deepEqual(
    positionChatTextSelectionToolbar(
      { left: 40, top: 100, bottom: 120 },
      { width: 200, height: 32 },
      { width: 800, height: 600 },
    ),
    { left: 40, top: 61 },
  )
  assert.deepEqual(
    positionChatTextSelectionToolbar(
      { left: 760, top: 10, bottom: 30 },
      { width: 200, height: 32 },
      { width: 800, height: 600 },
    ),
    { left: 592, top: 37 },
  )
})

test('selection toolbar waits for pointerup before appearing', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>')
  const previousWindow = globalThis.window
  const previousDocument = globalThis.document
  const previousNode = globalThis.Node
  const previousActEnvironment = (
    globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown }
  ).IS_REACT_ACT_ENVIRONMENT
  ;(globalThis as { window?: unknown }).window = dom.window
  ;(globalThis as { document?: unknown }).document = dom.window.document
  ;(globalThis as { Node?: unknown }).Node = dom.window.Node
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  dom.window.requestAnimationFrame = (callback) => dom.window.setTimeout(callback, 0)
  dom.window.cancelAnimationFrame = (id) => dom.window.clearTimeout(id)
  dom.window.Range.prototype.getClientRects = () => [{
    left: 40,
    top: 100,
    right: 140,
    bottom: 120,
    width: 100,
    height: 20,
    x: 40,
    y: 100,
    toJSON: () => ({}),
  }] as unknown as DOMRectList
  dom.window.Range.prototype.getBoundingClientRect = () => ({
    left: 40,
    top: 100,
    right: 140,
    bottom: 120,
    width: 100,
    height: 20,
    x: 40,
    y: 100,
    toJSON: () => ({}),
  })

  const rootElement = dom.window.document.getElementById('root')
  assert.ok(rootElement)
  const root = createRoot(rootElement)
  try {
    await act(async () => {
      root.render(React.createElement(
        ChatTextSelectionToolbar,
        { onAddToChat: () => {}, onAskInSideChat: () => {} },
        React.createElement('p', null, 'select me'),
      ))
    })
    const region = dom.window.document.querySelector('[data-chat-text-selection-region]')
    const textNode = region?.querySelector('p')?.firstChild
    assert.ok(region)
    assert.ok(textNode)

    region.dispatchEvent(new dom.window.Event('pointerdown', { bubbles: true }))
    const range = dom.window.document.createRange()
    range.selectNodeContents(textNode)
    dom.window.getSelection()?.removeAllRanges()
    dom.window.getSelection()?.addRange(range)
    await act(async () => {
      await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
    })
    assert.equal(dom.window.document.querySelector('[data-chat-text-selection-toolbar]'), null)

    await act(async () => {
      dom.window.document.dispatchEvent(new dom.window.Event('pointerup', { bubbles: true }))
      await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
    })
    assert.ok(dom.window.document.querySelector('[data-chat-text-selection-toolbar]'))
  } finally {
    await act(async () => root.unmount())
    if (previousWindow === undefined) delete (globalThis as { window?: unknown }).window
    else (globalThis as { window?: unknown }).window = previousWindow
    if (previousDocument === undefined) delete (globalThis as { document?: unknown }).document
    else (globalThis as { document?: unknown }).document = previousDocument
    if (previousNode === undefined) delete (globalThis as { Node?: unknown }).Node
    else (globalThis as { Node?: unknown }).Node = previousNode
    if (previousActEnvironment === undefined) {
      delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown })
        .IS_REACT_ACT_ENVIRONMENT
    } else {
      ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: unknown })
        .IS_REACT_ACT_ENVIRONMENT = previousActEnvironment
    }
    dom.window.close()
  }
})

test('sidechat quote attachments queue by surface and render as removable context cards', () => {
  const received: string[] = []
  enqueueChatSurfaceQuoteAttachment('sidechat:view-1', '  selected context  ')
  const unsubscribe = subscribeToChatSurfaceQuoteAttachments(
    'sidechat:view-1',
    (attachment) => received.push(attachment.text),
  )
  enqueueChatSurfaceQuoteAttachment('sidechat:view-2', 'other surface')

  assert.deepEqual(received, ['selected context'])
  const removed: string[] = []
  const feature = mergeQuoteAttachmentsIntoFeature(
    false,
    [{ id: 'quote-1', text: 'selected context' }],
    (id) => removed.push(id),
  )
  assert.notEqual(feature, false)
  if (feature) {
    assert.deepEqual(feature.items, [{
      id: 'quote-1',
      kind: 'quote',
      title: 'selected context',
      countsForSubmit: true,
    }])
    feature.onRemove?.('quote-1')
  }
  assert.deepEqual(removed, ['quote-1'])
  assert.equal(
    buildChatQuoteContext([{ id: 'quote-1', text: 'selected context' }]),
    '<selected_text_context>\nselected context\n</selected_text_context>',
  )
  unsubscribe()
})

test('selected text uses the compact shared attachment card', () => {
  const source = readFileSync(
    new URL('../../../packages/chat-ui/src/components/QuoteReferenceCard.tsx', import.meta.url),
    'utf8',
  )

  assert.match(source, /import \{ LetterText as TextInitial, X \} from 'lucide-react'/)
  assert.match(source, /<TextInitial className="h-4 w-4" strokeWidth=\{1\.6\} \/>/)
  assert.match(source, />\s*Selected Text\s*</)
  assert.match(source, /w-\[192px\]/)
  assert.match(source, /aria-label="Remove selected text"/)
  assert.match(source, /opacity-0/)
  assert.match(source, /group-hover\/quote:opacity-100/)
  assert.match(source, /group-focus-within\/quote:opacity-100/)
  assert.match(source, /MAX_DISPLAY_TEXT_LENGTH = 20/)
  assert.match(source, /const words = normalized\.split\(' '\)/)
  assert.match(source, /words\.slice\(0, Math\.min\(2, words\.length - 1\)\)/)
  assert.match(source, /return `\$\{start\}…\$\{words\.at\(-1\)\}`/)
  assert.match(source, /\{displayText\}/)
  assert.doesNotMatch(source, />\s*Quote\s*</)
})

test('the shared chat shell owns the selection toolbar for host and internal chat surfaces', () => {
  const chatInputSource = readFileSync(
    new URL('../../../packages/chat-ui/src/composer/ChatInput.tsx', import.meta.url),
    'utf8',
  )
  const surfaceSource = readFileSync(
    new URL('../../src/renderer/features/chat/components/chat-surface.tsx', import.meta.url),
    'utf8',
  )
  const internalChatSource = readFileSync(
    new URL('../../src/renderer/internal-pages/chat/main.tsx', import.meta.url),
    'utf8',
  )
  const commandBridgeSource = readFileSync(
    new URL('../../src/renderer/features/tabs/hooks/chat-command-bridge.ts', import.meta.url),
    'utf8',
  )
  const preloadSource = readFileSync(
    new URL('../../src/preload/contentview-keybindings.ts', import.meta.url),
    'utf8',
  )

  assert.match(
    surfaceSource,
    /export function ChatSurfaceCore[\s\S]*<ChatTextSelectionToolbar[\s\S]*messagesContent=\{messagesContent\}/,
  )
  assert.match(
    chatInputSource,
    /attachmentItem\.kind === 'quote'[\s\S]*<QuoteReferenceCard/,
  )
  assert.match(surfaceSource, /<ChatScrollableTranscript/)
  assert.match(surfaceSource, /handleAddSelectionToChat[\s\S]*addQuoteAttachment\(text\)/)
  assert.match(surfaceSource, /mergeQuoteAttachmentsIntoFeature/)
  assert.match(
    surfaceSource,
    /useState<\s*Record<string, ChatSurfaceQuoteAttachment\[\]>/,
  )
  assert.match(
    surfaceSource,
    /\[resolvedSurfaceId\]: \[\.\.\.\(current\[resolvedSurfaceId\] \?\? \[\]\), attachment\]/,
  )
  assert.doesNotMatch(surfaceSource, /quoteAttachmentState\.surfaceId/)
  assert.match(surfaceSource, /openDockedChat\(\s*undefined,[\s\S]*enqueueChatSurfaceQuoteAttachment/)
  assert.match(internalChatSource, /textSelectionActions: \{[\s\S]*handleAddSelectionToChat[\s\S]*handleAskSelectionInSideChat/)
  assert.match(internalChatSource, /handleAddSelectionToChat[\s\S]*addQuoteAttachment\(text\)/)
  assert.match(internalChatSource, /mergeQuoteAttachmentsIntoFeature/)
  assert.match(internalChatSource, /buildChatQuoteContext/)
  assert.doesNotMatch(internalChatSource, /appendChatTextSelectionToDraft/)
  assert.match(internalChatSource, /type: 'ask-in-side-chat'/)
  assert.match(commandBridgeSource, /'ask-in-side-chat': \(command\) => handleAskInSideChat/)
  assert.match(commandBridgeSource, /getDeps\(\)\.openDocked\(undefined, activeTab\.tabId/)
  assert.match(commandBridgeSource, /enqueueChatSurfaceQuoteAttachment\(`sidechat:\$\{browserViewContext\.id\}`/)
  assert.doesNotMatch(preloadSource, /text.selection|TextSelection/)
})
