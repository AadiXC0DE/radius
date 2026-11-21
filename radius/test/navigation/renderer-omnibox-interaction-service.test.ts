import assert from 'node:assert/strict'
import test from 'node:test'
import { parseNativeOmnibarResponse } from '@main/features/navigation/omnibar-native-payload'

import {
  RendererOmniboxInteractionService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-interaction-service.ts'
import type {
  OmnibarOverlayInputEvent,
  OmnibarOverlayShowRequest,
  OmnibarOverlayShowResponse,
} from '../../src/shared/omnibar-overlay/contracts.ts'

const showRequest: OmnibarOverlayShowRequest = {
  promptId: 'prompt-1',
  anchorRect: { x: 10, y: 20, width: 300, height: 456 },
  initialValue: 'radius',
  suggestions: [],
}

function createHarness() {
  const events: string[] = []
  const errors: unknown[] = []
  const service = new RendererOmniboxInteractionService({
    now: () => 100,
    recordDuration: (name) => { events.push(name) },
    recordEvent: (name) => { events.push(name) },
    reportError: (_message, error) => { errors.push(error) },
  })
  return { errors, events, service }
}

test('interaction service subscribes before show and finishes after response handling', async () => {
  const { service } = createHarness()
  const order: string[] = []
  let inputListener: ((event: OmnibarOverlayInputEvent) => void) | null = null

  const handled = await service.run({
    startedAtMs: 0,
    promptId: 'prompt-1',
    webContentsId: 42,
    canUseStreamingSession: true,
    showRequest,
    isPromptCurrent: () => true,
    subscribeInput: (listener) => {
      order.push('subscribe')
      inputListener = listener
      return () => { order.push('unsubscribe') }
    },
    bindInputSubscription: () => {
      order.push('bind')
      return true
    },
    showOverlay: async () => {
      order.push('show')
      inputListener?.({ promptId: 'prompt-1', type: 'input', value: 'r' })
      return { action: 'dismiss', value: null }
    },
    startInitialWork: () => { order.push('initial-work') },
    onInput: () => { order.push('input') },
    onResponse: () => { order.push('response') },
    finishPrompt: () => { order.push('finish') },
  })

  assert.equal(handled, true)
  assert.deepEqual(order, [
    'subscribe',
    'bind',
    'show',
    'input',
    'initial-work',
    'response',
    'finish',
  ])
})

test('creation actions hand focus to the new tab instead of restoring the opening page', async () => {
  const { service } = createHarness()
  let restored: boolean | undefined
  await service.run({
    startedAtMs: 0, promptId: 'prompt-1', webContentsId: 42,
    canUseStreamingSession: true, showRequest, isPromptCurrent: () => true,
    subscribeInput: () => () => {}, bindInputSubscription: () => true,
    showOverlay: async () => ({
      action: 'submit', value: '',
      selectedSuggestion: { id: 'new-chat', index: 1, type: 'radius-action' },
    }),
    startInitialWork: () => {}, onInput: () => {}, onResponse: () => {},
    finishPrompt: (_promptId, restorePageFocus) => { restored = restorePageFocus },
  })
  assert.equal(restored, false)
})

test('native dialog handoff finishes without restoring focus to the page', async () => {
  const { service } = createHarness()
  let restored: boolean | undefined
  await service.run({
    startedAtMs: 0, promptId: 'prompt-1', webContentsId: 42,
    canUseStreamingSession: true, showRequest, isPromptCurrent: () => true,
    subscribeInput: () => () => {}, bindInputSubscription: () => true,
    showOverlay: async () => parseNativeOmnibarResponse(JSON.stringify({
      action: 'dismiss', value: null, restorePageFocus: false,
    })),
    startInitialWork: () => {}, onInput: () => {}, onResponse: () => {},
    finishPrompt: (_promptId, restorePageFocus) => { restored = restorePageFocus },
  })
  assert.equal(restored, false)
})

test('interaction service returns fallback without dispatching a semantic response', async () => {
  const { service } = createHarness()
  let responseCount = 0
  let finishCount = 0

  const handled = await service.run({
    startedAtMs: 0,
    promptId: 'prompt-1',
    webContentsId: 42,
    canUseStreamingSession: false,
    showRequest,
    isPromptCurrent: () => true,
    subscribeInput: () => () => {},
    bindInputSubscription: () => true,
    showOverlay: async (): Promise<OmnibarOverlayShowResponse> => ({
      action: 'fallback',
      value: null,
    }),
    startInitialWork: () => {},
    onInput: () => {},
    onResponse: () => { responseCount += 1 },
    finishPrompt: () => { finishCount += 1 },
  })

  assert.equal(handled, false)
  assert.equal(responseCount, 0)
  assert.equal(finishCount, 1)
})

test('stale input and overlay responses cannot reach a replacement prompt', async () => {
  const { service } = createHarness()
  let current = true
  let inputCount = 0
  let responseCount = 0
  let inputListener: ((event: OmnibarOverlayInputEvent) => void) | null = null
  let resolveResponse: ((response: OmnibarOverlayShowResponse) => void) | null = null
  const response = new Promise<OmnibarOverlayShowResponse>((resolve) => {
    resolveResponse = resolve
  })

  const pending = service.run({
    startedAtMs: 0,
    promptId: 'prompt-1',
    webContentsId: 42,
    canUseStreamingSession: true,
    showRequest,
    isPromptCurrent: () => current,
    subscribeInput: (listener) => {
      inputListener = listener
      return () => {}
    },
    bindInputSubscription: () => true,
    showOverlay: () => response,
    startInitialWork: () => {},
    onInput: () => { inputCount += 1 },
    onResponse: () => { responseCount += 1 },
    finishPrompt: () => {},
  })
  current = false
  inputListener?.({ promptId: 'prompt-1', type: 'input', value: 'stale' })
  resolveResponse?.({ action: 'submit', value: 'stale' })

  assert.equal(await pending, true)
  assert.equal(inputCount, 0)
  assert.equal(responseCount, 0)
})

test('show failures report the error and still finish the prompt', async () => {
  const { errors, service } = createHarness()
  let finishCount = 0

  const handled = await service.run({
    startedAtMs: 0,
    promptId: 'prompt-1',
    webContentsId: 42,
    canUseStreamingSession: false,
    showRequest,
    isPromptCurrent: () => true,
    subscribeInput: () => () => {},
    bindInputSubscription: () => true,
    showOverlay: async () => { throw new Error('show failed') },
    startInitialWork: () => {},
    onInput: () => {},
    onResponse: () => {},
    finishPrompt: () => { finishCount += 1 },
  })

  assert.equal(handled, false)
  assert.equal(finishCount, 1)
  assert.equal((errors[0] as Error).message, 'show failed')
})
