import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererOmniboxQueryStateService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-query-state-service.ts'
import type { OmnibarOverlaySuggestion } from '../../src/shared/omnibar-overlay/contracts.ts'

function suggestion(
  id: string,
  overrides: Partial<OmnibarOverlaySuggestion> = {},
): OmnibarOverlaySuggestion {
  return {
    id,
    title: id,
    url: `https://${id}.test`,
    ...overrides,
  }
}

function createHarness() {
  let nextTimer = 1
  const timers = new Map<number, () => void>()
  const logs: Array<{ event: string; data?: Record<string, unknown> }> = []
  const service = new RendererOmniboxQueryStateService({
    clearTimeout: (handle) => { timers.delete(handle) },
    setTimeout: (callback) => {
      const handle = nextTimer++
      timers.set(handle, callback)
      return handle
    },
    logKeywordDebug: (event, _message, data) => { logs.push({ event, data }) },
  })
  return {
    logs,
    runTimers: () => {
      const callbacks = [...timers.values()]
      timers.clear()
      callbacks.forEach((callback) => callback())
    },
    service,
    timers,
  }
}

test('query state owns prompt identity, input generations, and submission lookup', () => {
  const { service } = createHarness()
  const initial = suggestion('initial')
  const version = service.begin({
    promptId: 'prompt-1',
    input: 'radius',
    suggestions: [initial],
  })

  assert.equal(service.promptId, 'prompt-1')
  assert.equal(service.input, 'radius')
  assert.equal(service.query, 'radius')
  assert.equal(service.inputVersion, version)
  assert.equal(service.suggestionsByValue.get(initial.url), initial)
  assert.equal(service.isCurrentInput({
    promptId: 'prompt-1',
    input: 'radius',
    inputVersion: version,
    isPromptCurrent: () => true,
  }), true)
  assert.equal(service.isCurrentQuery('prompt-1', ' radius '), true)

  assert.equal(service.finish('replacement'), false)
  assert.equal(service.finish('prompt-1'), true)
  assert.equal(service.promptId, null)
  assert.deepEqual(service.suggestions, [])
})

test('native AppKit scope metadata is authoritative over renderer inference', () => {
  const { service } = createHarness()
  service.begin({
    promptId: 'prompt-1',
    input: 'tabs',
    suggestions: [suggestion('keyword', {
      keyword: 'different',
      keywordHint: true,
    })],
  })

  const entered = service.processInput({
    promptId: 'prompt-1',
    type: 'input',
    value: '@tabs ',
    scopeActive: true,
    scopeChanged: true,
    scope: {
      keyword: '@tabs',
      label: 'Search Tabs',
      placeholder: 'Search tabs',
    },
    keywordModeEntryMethod: 'space-at-end',
  })
  assert.deepEqual(entered.keywordMode, {
    entryMethod: 'space-at-end',
    prefix: '@tabs',
    label: 'Search Tabs',
  })

  const cleared = service.processInput({
    promptId: 'prompt-1',
    type: 'input',
    value: '',
    scopeActive: false,
    scopeChanged: true,
  })
  assert.equal(cleared.keywordMode, null)
})

test('legacy native bridges still derive keyword mode from cached suggestions', () => {
  const { service } = createHarness()
  service.begin({
    promptId: 'prompt-1',
    input: 'tabs',
    suggestions: [suggestion('keyword', {
      fillIntoEdit: 'tabs ',
      keyword: 'tabs',
      keywordHint: true,
      keywordMode: true,
      keywordPlaceholder: 'Tabs',
      subtitle: 'Press Tab to search Tabs',
    })],
  })

  const transition = service.processInput({
    promptId: 'prompt-1',
    type: 'input',
    value: 'tabs ',
  })

  assert.equal(transition.keywordModeChanged, true)
  assert.deepEqual(transition.keywordMode, {
    entryMethod: 'space-at-end',
    prefix: 'tabs',
    label: 'Search Tabs',
  })
})

test('query state fences stale result batches and cancels superseded debounce work', () => {
  const { runTimers, service, timers } = createHarness()
  service.begin({ promptId: 'prompt-1', input: '', suggestions: [] })
  let firstRan = false
  let secondRan = false
  service.scheduleSuggest(() => { firstRan = true })
  service.scheduleSuggest(() => { secondRan = true })
  assert.equal(timers.size, 1)
  runTimers()
  assert.equal(firstRan, false)
  assert.equal(secondRan, true)

  service.noteBatchReceived('radius', 3)
  assert.equal(service.shouldApplyBatch('radius', 3), true)
  assert.equal(service.shouldApplyBatch('radius', 2), false)
  service.noteBatchReceived('native', 1)
  assert.equal(service.shouldApplyBatch('native', 1), true)
})

test('local scope suggestions preserve Electron tab identity without owning tab order', () => {
  const { service } = createHarness()
  service.begin({ promptId: 'prompt-1', input: '', suggestions: [] })
  service.processInput({
    promptId: 'prompt-1',
    type: 'input',
    value: '@tabs radius',
    scopeActive: true,
    scope: { keyword: '@tabs', label: 'Search Tabs' },
    keywordModeEntryMethod: 'space-at-end',
  })

  const suggestions = service.buildLocalSuggestions({
    promptId: 'prompt-1',
    input: '@tabs radius',
    tabs: [
      {
        tabId: 10,
        browserTabId: 10,
        title: 'Current',
        url: 'https://current.test',
        favicons: [],
      },
      {
        tabId: 20,
        browserTabId: 20,
        title: 'Radius Native Shell',
        url: 'https://radius.test',
        favicons: [],
      },
    ],
    activeTabId: 10,
    maxResults: 8,
  })

  assert.equal(suggestions?.length, 1)
  assert.equal(suggestions?.[0]?.tabId, 20)
  assert.equal(suggestions?.[0]?.type, 'tab-switch')
})
