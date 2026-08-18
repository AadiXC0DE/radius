import test from 'node:test'
import assert from 'node:assert/strict'

import {
  extractClientMessageIdFromPayload,
  extractDisplayTextFromPayload,
  extractHtmlContentFromPayload,
  extractImageAttachmentsFromPayload,
  extractMentionContextsFromPayload,
  extractRuntimeFromPayload,
  extractTabAttachmentsFromPayload,
  markUrlHandledOnce,
  shouldSkipDuplicateMessage,
  type DedupeWindowState,
  type HandledUrlsState,
} from '../../src/renderer/features/tabs/internal-pages/newtab-command-table.ts'

test('shouldSkipDuplicateMessage suppresses immediate replays of the same payload', () => {
  const state: DedupeWindowState = { lastInternalPageMessage: null }
  // First call records the message but is not a duplicate.
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'hi' }, 1000),
    false,
  )
  // Identical payload within 500ms is suppressed.
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'hi' }, 1100),
    true,
  )
})

test('shouldSkipDuplicateMessage lets through identical payloads after the dedupe window', () => {
  const state: DedupeWindowState = { lastInternalPageMessage: null }
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'hi' }, 1000),
    false,
  )
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'hi' }, 1600),
    false,
  )
})

test('shouldSkipDuplicateMessage distinguishes by channel + payload key', () => {
  const state: DedupeWindowState = { lastInternalPageMessage: null }
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'hi' }, 1000),
    false,
  )
  // Different channel resets the comparison.
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:attach-project', undefined, 1100),
    false,
  )
  // Different payload on the same channel is also fresh.
  assert.equal(
    shouldSkipDuplicateMessage(state, 'newtab:start-chat', { prompt: 'bye' }, 1200),
    false,
  )
})

test('markUrlHandledOnce returns false on first call and true on replay', () => {
  const state: HandledUrlsState = { handledCommandUrls: new Set() }
  assert.equal(markUrlHandledOnce(state, 'radius://newtab/#x-1'), false)
  assert.equal(state.handledCommandUrls.has('radius://newtab/#x-1'), true)
  assert.equal(markUrlHandledOnce(state, 'radius://newtab/#x-1'), true)
})

test('markUrlHandledOnce keeps separate URLs independent', () => {
  const state: HandledUrlsState = { handledCommandUrls: new Set() }
  assert.equal(markUrlHandledOnce(state, 'a'), false)
  assert.equal(markUrlHandledOnce(state, 'b'), false)
  assert.equal(markUrlHandledOnce(state, 'a'), true)
  assert.equal(markUrlHandledOnce(state, 'b'), true)
})

test('extractRuntimeFromPayload accepts well-formed runtime overrides', () => {
  assert.deepEqual(
    extractRuntimeFromPayload({
      runtime: {
        provider: 'pi',
        model: 'openai-codex/gpt-5.5',
        intelligenceLevel: 'xhigh',
        speed: 'fast',
        permissionMode: 'default',
        chatMode: 'plan',
      },
    }),
    {
      provider: 'pi',
      model: 'openai-codex/gpt-5.5',
      intelligenceLevel: 'xhigh',
      speed: 'fast',
      permissionMode: 'default',
      chatMode: 'plan',
    },
  )
})

test('extractRuntimeFromPayload rejects malformed payloads', () => {
  assert.equal(extractRuntimeFromPayload(undefined), undefined)
  assert.equal(extractRuntimeFromPayload(null), undefined)
  assert.equal(extractRuntimeFromPayload('not an object'), undefined)
  assert.equal(extractRuntimeFromPayload({}), undefined)
  assert.equal(extractRuntimeFromPayload({ runtime: null }), undefined)
  assert.equal(extractRuntimeFromPayload({ runtime: 'not an object' }), undefined)
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: 'pi' } }),
    undefined,
    'missing model should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { model: 'openai-codex/gpt-5.5' } }),
    undefined,
    'missing provider should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: '', model: 'openai-codex/gpt-5.5' } }),
    undefined,
    'empty provider should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: 'pi', model: '' } }),
    undefined,
    'empty model should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: 5, model: 'x' } }),
    undefined,
    'non-string provider should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: 'pi', model: 'x', intelligenceLevel: 5 } }),
    undefined,
    'non-string intelligence level should be rejected',
  )
  assert.equal(
    extractRuntimeFromPayload({ runtime: { provider: 'pi', model: 'x', speed: 5 } }),
    undefined,
    'non-string speed should be rejected',
  )
})

test('extractMentionContextsFromPayload keeps valid mention descriptors', () => {
  assert.deepEqual(
    extractMentionContextsFromPayload({
      mentionContexts: [
        { path: 'skill', id: 'visual-debug', label: 'visual-debug', commandId: 'visual-debug', kind: 'skill' },
        { path: '', id: 'invalid' },
        'invalid',
      ],
    }),
    [{ path: 'skill', id: 'visual-debug', label: 'visual-debug', commandId: 'visual-debug', kind: 'skill' }],
  )
  assert.equal(extractMentionContextsFromPayload({ mentionContexts: [] }), undefined)
  assert.equal(extractMentionContextsFromPayload({}), undefined)
})

test('extractHtmlContentFromPayload keeps non-empty TipTap HTML', () => {
  assert.equal(
    extractHtmlContentFromPayload({ htmlContent: ' <p>hello <span data-type="mention">skill</span></p> ' }),
    '<p>hello <span data-type="mention">skill</span></p>',
  )
  assert.equal(extractHtmlContentFromPayload({ htmlContent: '   ' }), undefined)
  assert.equal(extractHtmlContentFromPayload({ htmlContent: 5 }), undefined)
  assert.equal(extractHtmlContentFromPayload({}), undefined)
})

test('start-chat optimistic message metadata is validated at ingress', () => {
  assert.equal(
    extractClientMessageIdFromPayload({ clientMessageId: ' client-1 ' }),
    'client-1',
  )
  assert.equal(extractClientMessageIdFromPayload({ clientMessageId: 5 }), undefined)
  assert.equal(extractDisplayTextFromPayload({ displayText: ' hello ' }), 'hello')
  assert.deepEqual(
    extractTabAttachmentsFromPayload({
      tabAttachments: [
        { kind: 'browser-tab', tabId: 'tab:1', tabIds: ['tab:1'], title: 'One' },
        { kind: 'invalid', tabIds: [] },
      ],
    }),
    [{ kind: 'browser-tab', tabId: 'tab:1', tabIds: ['tab:1'], title: 'One' }],
  )
})

test('extractImageAttachmentsFromPayload keeps valid image attachment descriptors', () => {
  assert.deepEqual(
    extractImageAttachmentsFromPayload({
      imageAttachments: [
        {
          id: 'img-1',
          originalName: 'screenshot.png',
          mimeType: 'image/png',
          size: 42,
          createdAt: 123,
          dataUrl: 'data:image/png;base64,abc',
        },
        { id: 'missing-name', dataUrl: 'data:image/png;base64,abc' },
        'invalid',
      ],
    }),
    [
      {
        id: 'img-1',
        originalName: 'screenshot.png',
        mimeType: 'image/png',
        size: 42,
        createdAt: 123,
        dataUrl: 'data:image/png;base64,abc',
      },
    ],
  )
  assert.equal(extractImageAttachmentsFromPayload({ imageAttachments: [] }), undefined)
  assert.equal(extractImageAttachmentsFromPayload({}), undefined)
})
