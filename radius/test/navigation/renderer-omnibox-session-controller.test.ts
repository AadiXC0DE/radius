import assert from 'node:assert/strict'
import test from 'node:test'

import type {
  OmniboxCapableWebContents,
  OmniboxSuggestParams,
  OmniboxSuggestionResult,
  RendererOmniboxChromiumSessionStartOptions,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-chromium-session-service.ts'
import { RendererOmniboxQueryStateService } from '../../src/renderer/features/navigation/services/renderer-omnibox-query-state-service.ts'
import type {
  RendererOmniboxResultMapOptions,
  RendererOmniboxResultMapResult,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-result-mapper.ts'
import {
  RendererOmniboxSessionController,
  type RendererOmniboxSessionBeginOptions,
  type RendererOmniboxSessionControllerDependencies,
  type RendererOmniboxSessionControllerHost,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-session-controller.ts'
import type {
  RendererOmniboxSubmissionOptions,
  RendererOmniboxSubmissionResult,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-submission-service.ts'
import { DEFAULT_SEARCH_PROVIDER } from '../../src/shared/navigation/intent.ts'
import type {
  OmnibarOverlaySuggestion,
  OmnibarOverlayUpdateRequest,
} from '../../src/shared/omnibar-overlay/contracts.ts'

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

const defaultRows: OmnibarOverlaySuggestion[] = [
  { id: 'prompt-1:action:new-terminal', title: 'New Terminal', url: '', type: 'radius-action', paletteAction: 'new-terminal' },
  { id: 'prompt-1:action:new-chat', title: 'New Chat', url: '', type: 'radius-action', paletteAction: 'new-chat' },
]

test('default palette does not start search until typing and restores actions after clearing', async () => {
  const h = createHarness({ startResult: true })
  h.controller.begin(h.beginOptions({ canUseStreamingSession: true, defaultActions: defaultRows, suggestions: defaultRows }))
  h.controller.startInitialWork('prompt-1')
  assert.equal(h.starts.length, 0)
  assert.equal(h.suggestCalls.length, 0)
  h.controller.handleInput({ promptId: 'prompt-1', value: 'hello' })
  assert.equal(h.starts.length, 1)
  assert.deepEqual(h.queryState.suggestions, [])
  h.controller.handleInput({ promptId: 'prompt-1', value: '' })
  assert.deepEqual(h.queryState.suggestions, defaultRows)
  assert(h.chromiumStops > 0)
  await h.starts[0].onResult({ result: result('hello') }, 'stale-session')
  await settleAsyncWork()
  assert.deepEqual(h.queryState.suggestions, defaultRows)
  assert.equal(h.suggestCalls.length, 0)
})

test('empty palette executes only a currently displayed action and passes the Command modifier', async () => {
  const h = createHarness()
  const actions: Array<{ action: string; split: boolean }> = []
  h.controller.begin(h.beginOptions({ defaultActions: defaultRows, suggestions: defaultRows,
    performDefaultAction: async (action, split) => { actions.push({ action, split }) },
  }))
  await h.controller.handleResponse('prompt-1', {
    action: 'submit', value: '', commandHeld: true,
    selectedSuggestion: { id: defaultRows[1].id, index: 1, type: 'radius-action' },
  })
  assert.deepEqual(actions, [{ action: 'new-chat', split: true }])
  assert.equal(h.submissionCalls.length, 0)
  await h.controller.handleResponse('prompt-1', {
    action: 'submit', value: '', selectedSuggestion: { id: 'invented-action', index: 0, type: 'radius-action' },
  })
  h.controller.handleInput({ promptId: 'prompt-1', value: 'typed' })
  await h.controller.handleResponse('prompt-1', {
    action: 'submit', value: '', selectedSuggestion: { id: defaultRows[0].id, index: 0, type: 'radius-action' },
  })
  assert.equal(actions.length, 1)
  assert.equal(h.submissionCalls.length, 0)
})

test('clearing a prefilled search-page address restores executable actions and fences late results', async () => {
  for (const initialValue of ['https://www.google.com/search?q=meaning+of+life', 'what is the meaning of life']) {
    const h = createHarness({ startResult: true })
    const actions: string[] = []
    h.controller.begin(h.beginOptions({
      currentUrl: 'https://www.google.com/search?q=meaning+of+life', initialValue,
      canUseStreamingSession: true, defaultActions: defaultRows, suggestions: [],
      performDefaultAction: async action => { actions.push(action) },
    }))
    h.controller.startInitialWork('prompt-1')
    assert.equal(h.starts.length, 1)
    h.controller.handleInput({ promptId: 'prompt-1', value: '', preventInlineAutocomplete: true })
    assert.equal(h.queryState.input, '')
    assert.deepEqual(h.queryState.suggestions, defaultRows)
    assert.deepEqual(h.presentationUpdates.at(-1)?.suggestions, defaultRows)
    assert(h.chromiumStops > 0)
    await h.starts[0].onResult({ result: result(initialValue) }, 'obsolete-search')
    await settleAsyncWork()
    assert.deepEqual(h.queryState.suggestions, defaultRows)
    assert.deepEqual(h.presentationUpdates.at(-1)?.suggestions, defaultRows)
    assert.deepEqual(actions, [], 'Clearing is not a new-tab submission')
    assert.equal(await h.controller.handleResponse('prompt-1', {
      action: 'submit', value: '', selectedSuggestion: {
        id: defaultRows[0].id, index: 0, type: 'radius-action',
      },
    }), true)
    assert.deepEqual(actions, ['new-terminal'])
    assert.equal(h.submissionCalls.length, 0, 'Do not navigate to the old search instead')
  }
})

test('action submission is exactly once and is fenced after draining queued input', async () => {
  const drain = deferred<void>()
  const h = createHarness({ drainQueuedInputEvents: () => drain.promise })
  let commands = 0
  const response = {
    action: 'submit' as const, value: '',
    selectedSuggestion: { id: defaultRows[0].id, index: 0, type: 'radius-action' },
  }
  const options = () => h.beginOptions({
    defaultActions: defaultRows, suggestions: defaultRows,
    performDefaultAction: async () => { commands++ },
  })
  h.controller.begin(options())
  const pending = h.controller.handleResponse('prompt-1', response)
  h.controller.finish('prompt-1')
  h.controller.begin(options())
  drain.resolve()
  await pending
  assert.equal(commands, 0)
  await Promise.all([
    h.controller.handleResponse('prompt-1', response),
    h.controller.handleResponse('prompt-1', response),
  ])
  assert.equal(commands, 1)
})

test('refocusing the same empty palette keeps its default actions without zero-suggest', () => {
  const h = createHarness()
  h.controller.begin(h.beginOptions({ defaultActions: defaultRows, suggestions: defaultRows }))
  assert.equal(h.controller.retargetEmpty('prompt-1', 'focus-existing'), true)
  assert.deepEqual(h.queryState.suggestions, defaultRows)
  assert.equal(h.starts.length, 0)
})

test('only an accepted destination retains a split placeholder, not empty, stale, or switch-tab submissions', async () => {
  const results: RendererOmniboxSubmissionResult[] = [
    { kind: 'empty' }, { kind: 'local-noop' }, { kind: 'action' },
    { kind: 'switch-to-tab', targetTabId: 8 }, { kind: 'page-search', query: 'find' },
    { kind: 'reload', reason: 'same-url' }, { kind: 'native-open', isSearch: true },
    { kind: 'navigate', isSearch: false, selectedSuggestionType: null, target: 'https://chosen.test/' },
  ]
  for (const result of results) {
    const h = createHarness({ submit: async () => result })
    h.controller.begin(h.beginOptions())
    assert.equal(await h.controller.handleResponse('prompt-1', { action: 'submit', value: 'query' }),
      result.kind === 'native-open' || result.kind === 'navigate', result.kind)
    assert.equal(await h.controller.handleResponse('stale', { action: 'submit', value: 'query' }), false)
  }
  for (const action of defaultRows) {
    const h = createHarness()
    h.controller.begin(h.beginOptions({ defaultActions: defaultRows, suggestions: defaultRows,
      performDefaultAction: async () => {},
    }))
    assert.equal(await h.controller.handleResponse('prompt-1', {
      action: 'submit', value: '', selectedSuggestion: { id: action.id, index: defaultRows.indexOf(action), type: 'radius-action' },
    }), true)
  }
})

async function settleAsyncWork(): Promise<void> {
  await flush()
  await flush()
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, reject, resolve }
}

function suggestion(
  id: string,
  overrides: Partial<OmnibarOverlaySuggestion> = {},
): OmnibarOverlaySuggestion {
  return {
    id,
    title: id,
    url: `https://${id}.test/`,
    ...overrides,
  }
}

function result(
  input: string,
  id = 'native-match',
): OmniboxSuggestionResult {
  return {
    requestId: `request-${id}`,
    input,
    done: true,
    defaultIndex: 0,
    resultSeq: 1,
    suggestions: [{
      matchId: id,
      nativeLineIndex: 0,
      type: 'history-url',
      contents: id,
      description: '',
      destinationUrl: `https://${id}.test/`,
      fillIntoEdit: input,
    }],
  }
}

type PresentationUpdate = {
  promptId: string
  suggestions: OmnibarOverlaySuggestion[]
  keywordMode: unknown
  metadata?: OmnibarOverlayUpdateRequest
}

type HarnessOverrides = {
  drainQueuedInputEvents?: () => Promise<void>
  deleteSuggestion?: RendererOmniboxSessionControllerDependencies['actions']['deleteSuggestion']
  map?: (options: RendererOmniboxResultMapOptions) => Promise<RendererOmniboxResultMapResult>
  startResult?: boolean
  submit?: (options: RendererOmniboxSubmissionOptions) => Promise<RendererOmniboxSubmissionResult>
  suggest?: (params: OmniboxSuggestParams) => Promise<OmniboxSuggestionResult>
  updateInputResult?: boolean
}

function createHarness(overrides: HarnessOverrides = {}) {
  let nextTimer = 1
  const timers = new Map<number, () => void>()
  const durationEvents: Array<{ name: string; data?: Record<string, unknown> }> = []
  const recordedEvents: Array<{ name: string; data?: Record<string, unknown> }> = []
  const errors: Array<{ message: string; detail: unknown }> = []
  const starts: RendererOmniboxChromiumSessionStartOptions[] = []
  const updatedInputs: Array<{
    input: string
    options: Omit<OmniboxSuggestParams, 'input'>
  }> = []
  const presentationBegins: Array<{
    promptId: string
    suggestions: readonly OmnibarOverlaySuggestion[]
  }> = []
  const presentationFinishes: string[] = []
  const presentationResets: string[] = []
  const presentationUpdates: PresentationUpdate[] = []
  const suggestCalls: OmniboxSuggestParams[] = []
  const stoppedSuggestRequests: string[] = []
  const mapCalls: RendererOmniboxResultMapOptions[] = []
  const submissionCalls: RendererOmniboxSubmissionOptions[] = []
  let chromiumStops = 0

  const queryState = new RendererOmniboxQueryStateService(
    {
      clearTimeout: (handle) => { timers.delete(handle) },
      setTimeout: (callback) => {
        const handle = nextTimer++
        timers.set(handle, callback)
        return handle
      },
    },
    {
      buildSuggestions: () => null,
      keywordModeForInput: () => null,
    },
  )

  const webContents = {
    id: 42,
    omnibox: {
      suggest: async (params: OmniboxSuggestParams) => {
        suggestCalls.push(params)
        return overrides.suggest?.(params) ?? result(params.input)
      },
      stopSuggest: (requestId: string) => { stoppedSuggestRequests.push(requestId) },
    },
  } as unknown as OmniboxCapableWebContents

  const dependencies: RendererOmniboxSessionControllerDependencies = {
    actions: {
      deleteSuggestion: overrides.deleteSuggestion ?? (async () => ({ status: 'ignored' })),
    },
    chromium: {
      activateKeyword: () => true,
      hasSession: () => false,
      isAvailable: () => true,
      setSelection: () => true,
      start: (options) => {
        starts.push(options)
        return overrides.startResult ?? false
      },
      stop: () => { chromiumStops += 1 },
      updateInput: (input, options) => {
        updatedInputs.push({ input, options })
        return overrides.updateInputResult ?? false
      },
    },
    presentation: {
      beginPrompt: (promptId, suggestions) => {
        presentationBegins.push({ promptId, suggestions: [...suggestions] })
      },
      finishPrompt: (promptId) => {
        presentationFinishes.push(promptId)
        return true
      },
      resetPrompt: (promptId) => {
        presentationResets.push(promptId)
        return true
      },
      update: async (options) => {
        presentationUpdates.push({
          ...options,
          suggestions: [...options.suggestions],
          metadata: options.metadata as OmnibarOverlayUpdateRequest | undefined,
        })
        return true
      },
    },
    queryState,
    resultMapper: {
      map: async (options) => {
        mapCalls.push(options)
        if (overrides.map) return overrides.map(options)
        return {
          searchDescription: options.lastSearchDescription,
          suggestions: options.result.suggestions.map((item) => suggestion(item.matchId, {
            title: item.contents,
            url: item.destinationUrl,
            fillIntoEdit: item.fillIntoEdit,
            type: item.type,
            requestId: options.result.requestId,
            nativeLineIndex: item.nativeLineIndex,
          })),
        }
      },
    },
    submission: {
      submit: async (options) => {
        submissionCalls.push(options)
        return overrides.submit?.(options) ?? { kind: 'empty' }
      },
    },
  }
  const host: RendererOmniboxSessionControllerHost = {
    drainQueuedInputEvents: overrides.drainQueuedInputEvents ?? (async () => undefined),
    logKeywordDebug: () => undefined,
    logSearchDebug: () => undefined,
    now: () => 100,
    recordDuration: (name, _startedAtMs, data) => { durationEvents.push({ name, data }) },
    recordEvent: (name, data) => { recordedEvents.push({ name, data }) },
    reportError: (message, detail) => { errors.push({ message, detail }) },
  }
  const controller = new RendererOmniboxSessionController(dependencies, host)

  const beginOptions = (
    values: Partial<RendererOmniboxSessionBeginOptions> = {},
  ): RendererOmniboxSessionBeginOptions => ({
    activeTabId: 42,
    canUseStreamingSession: false,
    captureSearch: () => undefined,
    currentUrl: 'https://current.test/path',
    focusChat: () => undefined,
    initialValue: '',
    isPromptCurrent: (promptId) => promptId === 'prompt-1',
    isShowingFriendlyUrlValue: false,
    navigate: () => undefined,
    openPageSearch: () => undefined,
    promptId: 'prompt-1',
    readTabs: () => [],
    searchProvider: DEFAULT_SEARCH_PROVIDER,
    suggestions: [],
    webContents,
    ...values,
  })

  return {
    beginOptions,
    controller,
    durationEvents,
    errors,
    fireTimers: () => {
      const callbacks = [...timers.values()]
      timers.clear()
      callbacks.forEach((callback) => callback())
    },
    get chromiumStops() { return chromiumStops },
    mapCalls,
    presentationBegins,
    presentationFinishes,
    presentationResets,
    presentationUpdates,
    queryState,
    recordedEvents,
    starts,
    stoppedSuggestRequests,
    submissionCalls,
    suggestCalls,
    timers,
    updatedInputs,
    webContents,
  }
}

test('begin establishes browser-side state and startInitialWork chooses streaming', () => {
  const initial = suggestion('initial')
  const harness = createHarness({ startResult: true })
  harness.controller.begin(harness.beginOptions({
    canUseStreamingSession: true,
    initialValue: 'radius',
    suggestions: [initial],
  }))

  assert.equal(harness.queryState.promptId, 'prompt-1')
  assert.equal(harness.queryState.input, 'radius')
  assert.deepEqual(harness.queryState.suggestions, [initial])
  assert.deepEqual(harness.presentationBegins, [{
    promptId: 'prompt-1',
    suggestions: [initial],
  }])

  harness.controller.startInitialWork('prompt-1')

  assert.equal(harness.starts.length, 1)
  assert.equal(harness.starts[0]?.promptId, 'prompt-1')
  assert.equal(harness.starts[0]?.initialInput, 'radius')
  assert.equal(harness.starts[0]?.currentUrl, 'https://current.test/path')
  assert.equal(harness.starts[0]?.maxResults, 12)
  assert.deepEqual(harness.suggestCalls, [])

  harness.starts[0]?.onStarted?.()
  assert.equal(harness.updatedInputs[0]?.input, 'radius')
})

test('an empty launch palette starts Chromium zero-prefix suggestions without inventing rows', () => {
  const harness = createHarness({ startResult: true })
  harness.controller.begin(harness.beginOptions({ canUseStreamingSession: true, initialValue: '', currentUrl: '' }))
  harness.controller.startInitialWork('prompt-1')
  assert.equal(harness.starts.length, 1)
  assert.equal(harness.starts[0]?.initialInput, '')
  assert.equal(harness.starts[0]?.currentUrl, '')
  harness.starts[0]?.onStarted?.()
  assert.equal(harness.updatedInputs[0]?.input, '')
  assert.deepEqual(harness.queryState.suggestions, [])
})

test('typed input paints a fallback immediately, then runs one debounced native suggest', async () => {
  const harness = createHarness()
  harness.controller.begin(harness.beginOptions())

  harness.controller.handleInput({
    promptId: 'prompt-1',
    type: 'input',
    value: 'radius browser',
    preventInlineAutocomplete: true,
  })

  assert.equal(harness.presentationUpdates.length, 1)
  assert.equal(harness.presentationUpdates[0]?.suggestions[0]?.id, 'prompt-1:typed-search')
  assert.equal(harness.timers.size, 1)
  assert.equal(harness.suggestCalls.length, 0)

  harness.fireTimers()
  await settleAsyncWork()

  assert.equal(harness.suggestCalls.length, 1)
  assert.deepEqual(harness.suggestCalls[0], {
    input: 'radius browser',
    cursorPosition: 14,
    focusType: 'typed',
    currentUrl: 'https://current.test/path',
    preventInlineAutocomplete: true,
    preferKeyword: false,
    allowExactKeywordMatch: true,
    waitForDone: false,
    maxResults: 12,
  })
  assert.deepEqual(harness.errors, [])
  assert.equal(harness.presentationUpdates.at(-1)?.suggestions[0]?.id, 'native-match')
  assert.equal(harness.queryState.suggestions[0]?.id, 'native-match')
})

test('a one-shot result is fenced when input changes while the request is pending', async () => {
  const pending = deferred<OmniboxSuggestionResult>()
  const harness = createHarness({ suggest: () => pending.promise })
  harness.controller.begin(harness.beginOptions())

  harness.controller.handleInput({ promptId: 'prompt-1', value: 'old' })
  harness.fireTimers()
  assert.equal(harness.suggestCalls.length, 1)

  harness.controller.handleInput({ promptId: 'prompt-1', value: 'new' })
  pending.resolve(result('old', 'stale-native'))
  await settleAsyncWork()

  assert.equal(harness.queryState.input, 'new')
  assert.equal(harness.queryState.suggestions[0]?.id, 'prompt-1:typed-search')
  assert.equal(harness.mapCalls.length, 0)
  assert.equal(
    harness.presentationUpdates.some((update) =>
      update.suggestions.some((item) => item.id === 'stale-native')),
    false,
  )
  assert.equal(
    harness.durationEvents.some((event) =>
      event.name === 'addressBar.nativeOmnibar.requestUpdate.skipped' &&
      event.data?.reason === 'no-suggestions'),
    true,
  )
})

test('finish cancels pending work and stops both streaming and one-shot browser queries', () => {
  const harness = createHarness()
  let timerFired = false
  harness.controller.begin(harness.beginOptions())
  harness.queryState.scheduleSuggest(() => { timerFired = true })
  harness.queryState.setActiveSuggestRequestId('request-active')

  assert.equal(harness.controller.finish('other-prompt'), false)
  assert.equal(harness.controller.finish('prompt-1'), true)

  harness.fireTimers()
  assert.equal(timerFired, false)
  assert.equal(harness.chromiumStops, 1)
  assert.deepEqual(harness.stoppedSuggestRequests, ['request-active'])
  assert.deepEqual(harness.presentationFinishes, ['prompt-1'])
  assert.equal(harness.queryState.promptId, null)
})

test('blank-tab retarget stops the active one-shot request before resetting state', () => {
  const harness = createHarness()
  harness.controller.begin(harness.beginOptions({ currentUrl: 'about:blank' }))
  harness.queryState.setActiveSuggestRequestId('request-retarget')

  assert.equal(harness.controller.retargetEmpty('prompt-1', 'focus-existing'), true)
  assert.equal(harness.chromiumStops, 1)
  assert.deepEqual(harness.stoppedSuggestRequests, ['request-retarget'])
  assert.deepEqual(harness.presentationResets, ['prompt-1'])
  assert.equal(harness.queryState.input, '')
})

test('semantic responses route chat directly and submit through the injected effect ports', async () => {
  const routed: string[] = []
  const harness = createHarness({
    submit: async (options) => {
      routed.push(`latest:${options.ports.readLatestInput()}`)
      options.ports.openPageSearch('native renderer')
      options.ports.navigate('https://destination.test/')
      options.ports.captureSearch?.()
      return {
        kind: 'navigate',
        isSearch: true,
        selectedSuggestionType: null,
        target: 'https://destination.test/',
      }
    },
  })
  harness.controller.begin(harness.beginOptions({
    captureSearch: () => { routed.push('capture-search') },
    focusChat: () => { routed.push('focus-chat') },
    initialValue: 'radius',
    navigate: (target) => { routed.push(`navigate:${target}`) },
    openPageSearch: (query) => { routed.push(`page-search:${query}`) },
  }))

  await harness.controller.handleResponse('prompt-1', { action: 'chat', value: null })
  await harness.controller.handleResponse('prompt-1', {
    action: 'submit',
    value: 'radius',
  })

  assert.deepEqual(routed, [
    'focus-chat',
    'latest:radius',
    'page-search:native renderer',
    'navigate:https://destination.test/',
    'capture-search',
  ])
  assert.equal(harness.submissionCalls.length, 1)
  assert.equal(harness.submissionCalls[0]?.activeTabId, 42)
  assert.equal(harness.submissionCalls[0]?.api, harness.webContents.omnibox)
  assert.equal(
    harness.recordedEvents.some((event) =>
      event.name === 'addressBar.nativeOmnibar.submit.navigate' &&
      event.data?.submitTarget === 'https://destination.test/'),
    true,
  )
})
