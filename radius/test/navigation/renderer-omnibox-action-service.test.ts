import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererOmniboxActionService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-action-service.ts'
import type {
  OmniboxCapableWebContents,
  OmniboxSelectionPayload,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-chromium-session-service.ts'
import type { OmnibarOverlaySuggestion } from '../../src/shared/omnibar-overlay/contracts.ts'

type OmniboxApi = NonNullable<OmniboxCapableWebContents['omnibox']>

function suggestion(overrides: Partial<OmnibarOverlaySuggestion> = {}): OmnibarOverlaySuggestion {
  return {
    id: 'match-1',
    requestId: 'request-1',
    title: 'Result',
    subtitle: '',
    url: 'https://example.test/',
    type: 'history-url',
    nativeLineIndex: 2,
    ...overrides,
  }
}

function selection(): OmniboxSelectionPayload {
  return {
    requestId: 'request-1',
    matchId: 'match-1',
    index: 2,
    disposition: 'current-tab',
  }
}

function api(overrides: Partial<OmniboxApi> = {}): OmniboxApi {
  return {
    suggest: async () => ({ requestId: 'request', suggestions: [] }),
    ...overrides,
  }
}

test('deletion preserves native identity and keeps an empty streaming result empty', async () => {
  const calls: unknown[] = []
  const service = new RendererOmniboxActionService({ warn: () => {} })
  const result = await service.deleteSuggestion({
    api: api({
      deleteSuggestion: async (value) => {
        calls.push(value)
        return true
      },
    }),
    selectedSuggestion: { ...suggestion(), index: 7 },
    currentSuggestions: [suggestion()],
    hasStreamingSession: true,
    promptId: 'prompt',
    input: 'query',
    searchDescription: 'Google Search',
    isPromptCurrent: () => true,
  })

  assert.deepEqual(calls, [{ requestId: 'request-1', matchId: 'match-1', index: 2 }])
  assert.deepEqual(result, { status: 'deleted', suggestions: [] })
})

test('deletion restores typed-search fallback only for a current non-streaming prompt', async () => {
  const service = new RendererOmniboxActionService({ warn: () => {} })
  const result = await service.deleteSuggestion({
    api: api({ deleteSuggestion: async () => true }),
    selectedSuggestion: { ...suggestion(), index: 0 },
    currentSuggestions: [suggestion()],
    hasStreamingSession: false,
    promptId: 'prompt',
    input: 'query',
    searchDescription: 'Google Search',
    isPromptCurrent: () => true,
  })

  assert.equal(result.status, 'deleted')
  assert.equal(result.status === 'deleted' ? result.suggestions[0]?.id : null, 'prompt:typed-search')

  const stale = await service.deleteSuggestion({
    api: api({ deleteSuggestion: async () => true }),
    selectedSuggestion: { ...suggestion(), index: 0 },
    currentSuggestions: [suggestion()],
    hasStreamingSession: false,
    promptId: 'prompt',
    input: 'query',
    searchDescription: 'Google Search',
    isPromptCurrent: () => false,
  })
  assert.deepEqual(stale, { status: 'stale' })
})

test('explicit actions execute, record selection, and route returned commands in order', async () => {
  const calls: string[] = []
  const service = new RendererOmniboxActionService({ warn: () => {} })
  const result = await service.executeSelectionAction({
    api: api({
      executeAction: async () => {
        calls.push('execute')
        return {
          handled: true,
          actionId: 1,
          pedalId: 0,
          actionHint: '',
          openedUrl: '',
          command: 'share',
          error: '',
        }
      },
      recordSelection: async () => {
        calls.push('record')
      },
    }),
    selection: selection(),
    selectedSuggestion: suggestion(),
    actionIndex: 3,
    onCommand: async () => {
      calls.push('command')
      return true
    },
  })

  assert.deepEqual(result, { consumed: true })
  assert.deepEqual(calls, ['execute', 'record', 'command'])
})

test('an unhandled takeover action falls through while extension keyword selection is consumed', async () => {
  const recorded: OmniboxSelectionPayload[] = []
  const service = new RendererOmniboxActionService({ warn: () => {} })
  const omnibox = api({
    executeAction: async () => ({
      handled: false,
      actionId: 0,
      pedalId: 0,
      actionHint: '',
      openedUrl: '',
      command: '',
      error: 'not handled',
    }),
    recordSelection: async (value) => {
      recorded.push(value)
    },
  })
  const takeover = await service.executeSelectionAction({
    api: omnibox,
    selection: selection(),
    selectedSuggestion: suggestion({ hasTakeoverAction: true }),
    actionIndex: undefined,
    onCommand: async () => true,
  })
  assert.deepEqual(takeover, { consumed: false })

  const extension = await service.executeSelectionAction({
    api: omnibox,
    selection: selection(),
    selectedSuggestion: suggestion({ type: 'extension-keyword' }),
    actionIndex: undefined,
    onCommand: async () => true,
  })
  assert.deepEqual(extension, { consumed: true })
  assert.deepEqual(recorded, [selection()])
})

test('action commands route through injected product ports', async () => {
  const calls: string[] = []
  const service = new RendererOmniboxActionService({ warn: () => {} })
  await service.executeCommand('share', {
    share: () => { calls.push('share') },
    navigate: (url) => { calls.push(url) },
  })
  await service.executeCommand('clear-browsing-data-incognito', {
    navigate: (url) => { calls.push(url) },
  })
  await service.executeCommand('manage-passwords', {
    navigate: (url) => { calls.push(url) },
  })

  assert.deepEqual(calls, [
    'share',
    'radius://settings/clearBrowserData',
    'radius://password-manager/passwords',
  ])
})
