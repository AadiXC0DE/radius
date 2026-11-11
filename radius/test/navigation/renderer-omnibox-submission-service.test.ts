import assert from 'node:assert/strict'
import test from 'node:test'

import { RendererOmniboxActionService } from '../../src/renderer/features/navigation/services/renderer-omnibox-action-service.ts'
import type {
  OmniboxCapableWebContents,
  OmniboxSelectionPayload,
  OmniboxSessionSelection,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-chromium-session-service.ts'
import { RendererOmniboxLocalScopeService } from '../../src/renderer/features/navigation/services/renderer-omnibox-local-scope-service.ts'
import {
  RendererOmniboxSubmissionService,
  type RendererOmniboxSubmissionOptions,
  type RendererOmniboxSubmissionPorts,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-submission-service.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import { DEFAULT_SEARCH_PROVIDER } from '../../src/shared/navigation/intent.ts'
import type { OmnibarOverlaySuggestion } from '../../src/shared/omnibar-overlay/contracts.ts'

type OmniboxApi = NonNullable<OmniboxCapableWebContents['omnibox']>

function suggestion(overrides: Partial<OmnibarOverlaySuggestion> = {}): OmnibarOverlaySuggestion {
  return {
    id: 'match-1',
    requestId: 'request-1',
    title: 'Example',
    subtitle: 'example.test',
    url: 'https://example.test/',
    fillIntoEdit: 'example.test',
    type: 'history-url',
    nativeLineIndex: 3,
    ...overrides,
  }
}

function tab(tabId: number, title: string, url: string): BrowserTab {
  return {
    tabId,
    browserTabId: tabId,
    title,
    url,
    favicons: [],
  } as BrowserTab
}

function api(overrides: Partial<OmniboxApi> = {}): OmniboxApi {
  return {
    suggest: async () => ({ requestId: 'request', suggestions: [] }),
    ...overrides,
  }
}

type Calls = {
  drained: number
  selections: OmniboxSessionSelection[]
  pageSearches: string[]
  switchedTabs: number[]
  reloads: number
  navigations: string[]
  shares: number
  searches: number
}

function ports(latestInput: string, calls: Calls): RendererOmniboxSubmissionPorts {
  return {
    drainQueuedInputEvents: async () => { calls.drained += 1 },
    readLatestInput: () => latestInput,
    setSessionSelection: (selection) => { calls.selections.push(selection) },
    openPageSearch: (query) => { calls.pageSearches.push(query) },
    switchToTab: (tabId) => { calls.switchedTabs.push(tabId) },
    reload: () => { calls.reloads += 1 },
    navigate: (url) => { calls.navigations.push(url) },
    share: () => { calls.shares += 1 },
    captureSearch: () => { calls.searches += 1 },
  }
}

function createCalls(): Calls {
  return {
    drained: 0,
    selections: [],
    pageSearches: [],
    switchedTabs: [],
    reloads: 0,
    navigations: [],
    shares: 0,
    searches: 0,
  }
}

function createService(warnings: unknown[] = []): RendererOmniboxSubmissionService {
  const warn = (message: string, detail?: unknown): void => {
    warnings.push([message, detail])
  }
  return new RendererOmniboxSubmissionService(
    new RendererOmniboxLocalScopeService(),
    new RendererOmniboxActionService({ warn }),
    { warn },
  )
}

test('new-tab palette never opens a current-tab Chromium selection or reloads its source', async () => {
  const dispositions: string[] = []
  const row = suggestion()
  const { calls, value } = options({ opensNewTab: true,
    response: { action: 'submit', value: row.url, selectedSuggestion: { id: row.id, requestId: row.requestId, index: 0 } },
    currentUrl: row.url!, suggestions: [row], suggestionsByValue: new Map([[row.url!, row]]),
    api: api({ openSelection: async (selection) => {
      dispositions.push(selection.disposition)
      return { handled: true, openedUrl: row.url!, alternateNavUrl: '', disposition: selection.disposition,
        destinationUrlEnteredWithoutScheme: false, destinationUrlEnteredWithHttpScheme: false, command: '', error: '' }
    } }),
  })
  await createService().submit(value)
  assert.deepEqual(dispositions, ['new-foreground-tab'])
  assert.equal(calls.reloads, 0)
  assert.deepEqual(calls.navigations, [], 'the accepted native operation is not duplicated by Radius')
})

test('submitting the preselected source URL preserves Command-T versus address-edit destinations', async () => {
  const url = 'https://example.test/path?q=a%20b#details'
  for (const opensNewTab of [false, true]) {
    const { calls, value } = options({
      opensNewTab,
      initialValue: url,
      currentUrl: url,
      response: { action: 'submit', value: url },
      suggestions: [],
      suggestionsByValue: new Map(),
      api: undefined,
    }, url)
    const result = await createService().submit(value)
    assert.equal(result.kind, opensNewTab ? 'navigate' : 'reload')
    assert.deepEqual(calls.navigations, opensNewTab ? [url] : [])
    assert.equal(calls.reloads, opensNewTab ? 0 : 1)
    assert.equal(calls.searches, 0)
  }
})

test('new-tab palette retains foreground disposition for native actions and extension selection', async () => {
  const dispositions: string[] = []
  const row = suggestion({ hasTakeoverAction: true })
  const { calls, value } = options({ opensNewTab: true,
    response: { action: 'submit', value: row.url, selectedSuggestion: { id: row.id, requestId: row.requestId, index: 0 } },
    suggestions: [row], suggestionsByValue: new Map([[row.url!, row]]),
    api: api({ executeAction: async (selection) => {
      dispositions.push(selection.disposition)
      return { handled: true, actionId: 1, pedalId: 0, actionHint: '', openedUrl: '', command: '', error: '' }
    }, recordSelection: async selection => { dispositions.push(selection.disposition) } }),
  })
  assert.deepEqual(await createService().submit(value), { kind: 'action' })
  assert.deepEqual(dispositions, ['new-foreground-tab', 'new-foreground-tab'])
  assert.deepEqual(calls.navigations, [])
  assert.equal(calls.reloads, 0)
})

function options(overrides: Partial<RendererOmniboxSubmissionOptions> = {}) {
  const calls = createCalls()
  const base: RendererOmniboxSubmissionOptions = {
    response: { action: 'submit', value: 'example.test' },
    initialValue: 'https://current.test/',
    currentUrl: 'https://current.test/',
    isShowingFriendlyUrlValue: false,
    suggestions: [],
    suggestionsByValue: new Map(),
    tabs: [],
    activeTabId: 1,
    searchProvider: DEFAULT_SEARCH_PROVIDER,
    api: api(),
    ports: ports('example.test', calls),
  }
  return { calls, value: { ...base, ...overrides } }
}

test('submission drains queued input and prefers a newer typed search over a stale search row', async () => {
  const stale = suggestion({
    title: 'rad',
    url: 'https://www.google.com/search?q=rad',
    fillIntoEdit: 'rad',
    type: 'search-suggest',
  })
  let nativeOpenCount = 0
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: 'rad',
      selectedSuggestion: { id: stale.id, index: 0, requestId: stale.requestId },
    },
    suggestions: [stale],
    suggestionsByValue: new Map([['rad', stale]]),
    api: api({
      openSelection: async () => {
        nativeOpenCount += 1
        throw new Error('stale native selection must not open')
      },
    }),
  })
  value.ports = ports('radius browser', calls)

  const result = await createService().submit(value)

  assert.equal(calls.drained, 1)
  assert.equal(nativeOpenCount, 0)
  assert.deepEqual(calls.selections, [])
  assert.deepEqual(calls.navigations, ['https://www.google.com/search?q=radius%20browser'])
  assert.equal(calls.searches, 1)
  assert.deepEqual(result, {
    kind: 'navigate',
    isSearch: true,
    selectedSuggestionType: null,
    target: 'https://www.google.com/search?q=radius%20browser',
  })
})

test('a selected non-search row keeps native identity even when later input shares its prefix', async () => {
  const selected = suggestion({ nativeLineIndex: 7 })
  const opened: OmniboxSelectionPayload[] = []
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: 'example',
      selectedSuggestion: { id: selected.id, index: 0, requestId: selected.requestId },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([['example', selected]]),
    api: api({
      openSelection: async (selection) => {
        opened.push(selection)
        return {
          handled: true,
          openedUrl: selected.url,
          alternateNavUrl: '',
          disposition: 'current-tab',
          destinationUrlEnteredWithoutScheme: false,
          destinationUrlEnteredWithHttpScheme: false,
          command: '',
          error: '',
        }
      },
    }),
  })
  value.ports = ports('example extended', calls)

  const result = await createService().submit(value)

  assert.deepEqual(opened, [{
    requestId: 'request-1',
    matchId: 'match-1',
    index: 7,
    disposition: 'current-tab',
  }])
  assert.deepEqual(calls.selections, [{
    line: 7,
    actionIndex: 0,
    state: 'normal',
    matchId: 'match-1',
  }])
  assert.deepEqual(result, { kind: 'native-open', isSearch: false })
})

test('selection identity is recovered by id when the native overlay index is stale', async () => {
  const first = suggestion({ id: 'first', requestId: 'request', nativeLineIndex: undefined })
  const target = suggestion({ id: 'target', requestId: 'request', nativeLineIndex: undefined })
  const opened: OmniboxSelectionPayload[] = []
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: target.url,
      selectedSuggestion: { id: target.id, index: 0, requestId: target.requestId },
    },
    suggestions: [first, target],
    suggestionsByValue: new Map([[target.url, target]]),
    api: api({
      openSelection: async (selection) => {
        opened.push(selection)
        return {
          handled: true,
          openedUrl: target.url,
          alternateNavUrl: '',
          disposition: 'current-tab',
          destinationUrlEnteredWithoutScheme: false,
          destinationUrlEnteredWithHttpScheme: false,
          command: '',
          error: '',
        }
      },
    }),
  })
  value.ports = ports(target.url, calls)

  await createService().submit(value)

  assert.equal(opened[0]?.index, 1)
  assert.equal(calls.selections[0]?.line, 1)
})

test('page scope and confirmed tab switches are consumed through native-safe ports', async () => {
  const page = options({
    response: { action: 'submit', value: '@page native renderer' },
  })
  page.value.ports = ports('@page native renderer', page.calls)
  assert.deepEqual(await createService().submit(page.value), {
    kind: 'page-search',
    query: 'native renderer',
  })
  assert.deepEqual(page.calls.pageSearches, ['native renderer'])

  const tabSuggestion = suggestion({
    id: 'tab-2',
    requestId: undefined,
    title: 'Target',
    url: 'https://target.test/',
    type: 'tab-switch',
    tabId: 2,
    hasTabMatch: true,
  })
  const switchTab = options({
    response: {
      action: 'submit',
      value: '@tabs target',
      selectedSuggestion: {
        id: tabSuggestion.id,
        index: 0,
        tabSwitchConfirmed: true,
      },
    },
    suggestions: [tabSuggestion],
    suggestionsByValue: new Map([['@tabs target', tabSuggestion]]),
    tabs: [tab(1, 'Current', 'https://current.test/'), tab(2, 'Target', tabSuggestion.url)],
  })
  switchTab.value.ports = ports('@tabs target', switchTab.calls)
  assert.deepEqual(await createService().submit(switchTab.value), {
    kind: 'switch-to-tab',
    targetTabId: 2,
  })
  assert.deepEqual(switchTab.calls.switchedTabs, [2])

  switchTab.value.response = {
    ...switchTab.value.response,
    selectedSuggestion: {
      ...switchTab.value.response.selectedSuggestion!,
      tabSwitchConfirmed: false,
    },
  }
  switchTab.calls.switchedTabs.length = 0
  assert.deepEqual(await createService().submit(switchTab.value), { kind: 'local-noop' })
  assert.deepEqual(switchTab.calls.switchedTabs, [])
  assert.deepEqual(switchTab.calls.navigations, [])
})

test('a confirmed request-backed tab switch does not record or open the selection separately', async () => {
  const selected = suggestion({
    type: 'open-tab',
    tabId: 2,
    hasTabMatch: true,
    url: 'https://target.test/',
  })
  const recorded: OmniboxSelectionPayload[] = []
  let nativeOpenCount = 0
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: selected.url,
      selectedSuggestion: {
        id: selected.id,
        index: 0,
        requestId: selected.requestId,
        tabSwitchConfirmed: true,
      },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([[selected.url, selected]]),
    tabs: [tab(1, 'Current', 'https://current.test/'), tab(2, 'Target', selected.url)],
    api: api({
      openSelection: async () => {
        nativeOpenCount += 1
        throw new Error('renderer tab switch must win')
      },
      recordSelection: async (selection) => { recorded.push(selection) },
    }),
  })
  value.ports = ports(selected.url, calls)

  assert.deepEqual(await createService().submit(value), {
    kind: 'switch-to-tab',
    targetTabId: 2,
  })
  assert.deepEqual(calls.switchedTabs, [2])
  assert.deepEqual(recorded, [])
  assert.equal(nativeOpenCount, 0)
})

test('explicit native actions run before tab switching or fallback navigation', async () => {
  const selected = suggestion()
  const recorded: OmniboxSelectionPayload[] = []
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: selected.url,
      selectedSuggestion: {
        id: selected.id,
        index: 0,
        requestId: selected.requestId,
        actionIndex: 2,
      },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([[selected.url, selected]]),
    api: api({
      executeAction: async () => ({
        handled: true,
        actionId: 2,
        pedalId: 0,
        actionHint: '',
        openedUrl: '',
        command: 'share',
        error: '',
      }),
      recordSelection: async (selection) => { recorded.push(selection) },
    }),
  })
  value.ports = ports(selected.url, calls)

  assert.deepEqual(await createService().submit(value), { kind: 'action' })
  assert.equal(calls.shares, 1)
  assert.equal(recorded.length, 1)
  assert.deepEqual(calls.navigations, [])
})

test('Radius aliases bypass native openSelection and navigate to the resolved load target', async () => {
  const selected = suggestion({ url: 'radius://downloads', fillIntoEdit: 'radius://downloads' })
  const recorded: OmniboxSelectionPayload[] = []
  let nativeOpenCount = 0
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: selected.url,
      selectedSuggestion: { id: selected.id, index: 0, requestId: selected.requestId },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([[selected.url, selected]]),
    api: api({
      openSelection: async () => {
        nativeOpenCount += 1
        throw new Error('alias must use renderer navigation')
      },
      recordSelection: async (selection) => { recorded.push(selection) },
    }),
  })
  value.ports = ports(selected.url, calls)

  const result = await createService().submit(value)

  assert.equal(nativeOpenCount, 0)
  assert.equal(recorded.length, 1)
  assert.deepEqual(calls.navigations, ['chrome://downloads'])
  assert.deepEqual(result, {
    kind: 'navigate',
    isSearch: false,
    selectedSuggestionType: 'history-url',
    target: 'chrome://downloads',
  })
})

test('handled native search selection records analytics and routes returned product commands', async () => {
  const selected = suggestion({
    title: 'weather today',
    url: 'https://www.google.com/search?q=weather+today',
    fillIntoEdit: 'weather today',
    type: 'search-suggest',
  })
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: selected.fillIntoEdit ?? '',
      selectedSuggestion: { id: selected.id, index: 0, requestId: selected.requestId },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([[selected.fillIntoEdit ?? '', selected]]),
    api: api({
      openSelection: async () => ({
        handled: true,
        openedUrl: selected.url,
        alternateNavUrl: '',
        disposition: 'current-tab',
        destinationUrlEnteredWithoutScheme: false,
        destinationUrlEnteredWithHttpScheme: false,
        command: 'share',
        error: '',
      }),
    }),
  })
  value.ports = ports(selected.fillIntoEdit ?? '', calls)

  assert.deepEqual(await createService().submit(value), {
    kind: 'native-open',
    isSearch: true,
  })
  assert.equal(calls.searches, 1)
  assert.equal(calls.shares, 1)
})

test('unhandled native selections fall back through attribution and reload policy', async () => {
  const warnings: unknown[] = []
  const selected = suggestion({ url: 'https://current.test/' })
  const recorded: OmniboxSelectionPayload[] = []
  const { calls, value } = options({
    response: {
      action: 'submit',
      value: selected.url,
      selectedSuggestion: { id: selected.id, index: 0, requestId: selected.requestId },
    },
    suggestions: [selected],
    suggestionsByValue: new Map([[selected.url, selected]]),
    api: api({
      openSelection: async () => ({
        handled: false,
        openedUrl: '',
        alternateNavUrl: '',
        disposition: 'current-tab',
        destinationUrlEnteredWithoutScheme: false,
        destinationUrlEnteredWithHttpScheme: false,
        command: '',
        error: 'not handled',
      }),
      recordSelection: async (selection) => { recorded.push(selection) },
    }),
  })
  value.ports = ports(selected.url, calls)

  assert.deepEqual(await createService(warnings).submit(value), {
    kind: 'reload',
    reason: 'same-url',
  })
  assert.equal(calls.reloads, 1)
  assert.equal(recorded.length, 1)
  assert.deepEqual(warnings, [[
    '[omnibox] native selection was not opened',
    'not handled',
  ]])
})

test('friendly display submission reloads before fallback navigation', async () => {
  const { calls, value } = options({
    response: { action: 'submit', value: 'example.test' },
    initialValue: 'example.test',
    currentUrl: 'https://example.test/',
    isShowingFriendlyUrlValue: true,
  })
  value.ports = ports('example.test', calls)

  assert.deepEqual(await createService().submit(value), {
    kind: 'reload',
    reason: 'friendly-url',
  })
  assert.equal(calls.reloads, 1)
  assert.deepEqual(calls.navigations, [])
})


test('empty-window selections create a tab from the Chromium-resolved URL', async () => {
  const row = suggestion()
  const resolvedUrl = 'https://resolved.test/result'
  const { calls, value } = options({ opensNewTab: true, activeTabId: null,
    response: { action: 'submit', value: row.url, selectedSuggestion: { id: row.id, requestId: row.requestId, index: 0 } },
    currentUrl: '', suggestions: [row], suggestionsByValue: new Map([[row.url!, row]]),
    api: api({ openSelection: async selection => ({ handled: true, openedUrl: resolvedUrl,
      alternateNavUrl: '', disposition: selection.disposition, command: '', error: '',
      destinationUrlEnteredWithoutScheme: false, destinationUrlEnteredWithHttpScheme: false }) }),
  })
  assert.equal((await createService().submit(value)).kind, 'native-open')
  assert.deepEqual(calls.navigations, [resolvedUrl])
  assert.equal(calls.reloads, 0)
})

test('empty-window extension handling without a destination does not invent a tab', async () => {
  const row = suggestion({ type: 'extension-omnibox', provider: 'extension-omnibox' })
  const { calls, value } = options({ opensNewTab: true, activeTabId: null,
    response: { action: 'submit', value: row.url, selectedSuggestion: { id: row.id, requestId: row.requestId, index: 0 } },
    currentUrl: '', suggestions: [row], suggestionsByValue: new Map([[row.url!, row]]),
    api: api({ openSelection: async selection => ({ handled: true, openedUrl: '',
      alternateNavUrl: '', disposition: selection.disposition, command: '', error: '',
      destinationUrlEnteredWithoutScheme: false, destinationUrlEnteredWithHttpScheme: false }) }),
  })
  await createService().submit(value)
  assert.deepEqual(calls.navigations, [])
})
