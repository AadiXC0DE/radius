import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RendererOmniboxLocalScopeService,
} from '../../src/renderer/features/navigation/services/renderer-omnibox-local-scope-service.ts'
import type { BrowserTab } from '../../src/renderer/features/tabs/runtime/browser-tab-model.ts'
import type { OmnibarOverlaySuggestion } from '../../src/shared/omnibar-overlay/contracts.ts'

function tab(tabId: number, title: string, url: string): BrowserTab {
  return {
    tabId,
    browserTabId: tabId,
    title,
    url,
    favicons: [],
  } as BrowserTab
}

const service = new RendererOmniboxLocalScopeService()

test('local scope service identifies page and tab keyword modes', () => {
  assert.deepEqual(service.keywordModeForInput('@tabs radius'), {
    entryMethod: 'space-at-end',
    prefix: '@tabs',
    label: 'Search Tabs',
  })
  assert.deepEqual(service.keywordModeForInput('needle', '@page'), {
    entryMethod: 'space-at-end',
    prefix: '@page',
    label: 'Search Page',
  })
  assert.equal(service.keywordModeForInput('ordinary search'), null)
})

test('local scope service preserves the null versus empty scoped-result contract', () => {
  assert.equal(service.buildSuggestions({
    promptId: 'prompt',
    input: '@tabs',
    tabs: [],
    activeTabId: null,
    maxResults: 8,
  }), null)
  assert.deepEqual(service.buildSuggestions({
    promptId: 'prompt',
    input: '@tabs ',
    tabs: [],
    activeTabId: null,
    maxResults: 8,
  }), [])
  assert.deepEqual(service.buildSuggestions({
    promptId: 'prompt',
    input: 'missing',
    activePrefix: '@tabs',
    tabs: [tab(2, 'Target', 'https://target.test/')],
    activeTabId: null,
    maxResults: 8,
  }), [])
})

test('local scope service projects tab suggestions from the supplied authoritative snapshot', () => {
  const suggestions = service.buildSuggestions({
    promptId: 'prompt',
    input: '@tabs radius',
    tabs: [
      tab(1, 'Current Radius', 'https://current.test/'),
      tab(2, 'Radius Docs', 'https://docs.test/'),
      tab(3, 'Other', 'https://radius.test/guide'),
    ],
    activeTabId: 1,
    maxResults: 8,
  })

  assert.deepEqual(suggestions?.map((suggestion) => suggestion.tabId), [2, 3])
  assert.equal(suggestions?.[0]?.type, 'tab-switch')
  assert.equal(suggestions?.[0]?.hasTabMatch, true)
})

test('local tab projection excludes the active browser identity as well as the Radius tab id', () => {
  const activeByBrowserId = {
    ...tab(9, 'Current Alias', 'https://current.test/'),
    browserTabId: 1,
  }
  const suggestions = service.buildSuggestions({
    promptId: 'prompt',
    input: '@tabs current',
    tabs: [activeByBrowserId, tab(2, 'Other Current', 'https://other.test/current')],
    activeTabId: 1,
    maxResults: 8,
  })

  assert.deepEqual(suggestions?.map((suggestion) => suggestion.tabId), [2])
})

test('local scope service resolves page search without browser navigation', () => {
  const resolution = service.resolveSubmission({
    input: '@page native tabs',
    selectedSuggestion: undefined,
    tabSwitchConfirmed: false,
    suggestions: [],
    tabs: [],
    activeTabId: 1,
  })

  assert.equal(resolution.pageSearchQuery, 'native tabs')
  assert.equal(resolution.openTabId, null)
  assert.equal(resolution.consumeWithoutNavigation, true)
})

test('blank page scope submission is consumed as a no-op', () => {
  const resolution = service.resolveSubmission({
    input: '',
    activePrefix: '@page',
    selectedSuggestion: undefined,
    tabSwitchConfirmed: false,
    suggestions: [],
    tabs: [],
    activeTabId: 1,
  })

  assert.equal(resolution.pageSearchQuery, '')
  assert.equal(resolution.consumeWithoutNavigation, true)
})

test('local tab submission requires native confirmation and resolves stable tab identity', () => {
  const tabs = [
    tab(1, 'Current', 'https://current.test/'),
    tab(2, 'Target', 'https://target.test/path'),
  ]
  const suggestion: OmnibarOverlaySuggestion = {
    id: 'prompt:tab-search:2',
    title: 'Target',
    subtitle: 'https://target.test/path',
    url: 'https://target.test/path',
    fillIntoEdit: 'Target',
    type: 'tab-switch',
    hasTabMatch: true,
    tabId: 2,
  }

  const unconfirmed = service.resolveSubmission({
    input: '@tabs target',
    selectedSuggestion: suggestion,
    tabSwitchConfirmed: false,
    suggestions: [suggestion],
    tabs,
    activeTabId: 1,
  })
  assert.equal(unconfirmed.openTabId, null)
  assert.equal(unconfirmed.consumeWithoutNavigation, true)

  const confirmed = service.resolveSubmission({
    input: '@tabs target',
    selectedSuggestion: suggestion,
    tabSwitchConfirmed: true,
    suggestions: [suggestion],
    tabs,
    activeTabId: 1,
  })
  assert.equal(confirmed.openTabId, 2)
})

test('an explicitly selected non-tab row suppresses the local first-tab fallback', () => {
  const tabSuggestion: OmnibarOverlaySuggestion = {
    id: 'prompt:tab-search:2',
    title: 'Target',
    subtitle: 'https://target.test/',
    url: 'https://target.test/',
    type: 'tab-switch',
    hasTabMatch: true,
    tabId: 2,
  }
  const selectedSearch: OmnibarOverlaySuggestion = {
    id: 'selected-search',
    title: 'target',
    subtitle: 'Google Search',
    url: 'target',
    type: 'search',
  }
  const resolution = service.resolveSubmission({
    input: '@tabs target',
    selectedSuggestion: selectedSearch,
    tabSwitchConfirmed: true,
    suggestions: [tabSuggestion],
    tabs: [tab(2, 'Target', 'https://target.test/')],
    activeTabId: 1,
  })

  assert.equal(resolution.openTabId, null)
  assert.equal(resolution.consumeWithoutNavigation, true)
})

test('open-tab suggestions outside a local scope can still resolve by normalized URL', () => {
  const suggestion: OmnibarOverlaySuggestion = {
    id: 'chromium-open-tab',
    title: 'Target',
    subtitle: 'target.test',
    url: 'https://target.test',
    type: 'open-tab',
    hasTabMatch: true,
  }
  const resolution = service.resolveSubmission({
    input: 'target',
    selectedSuggestion: suggestion,
    tabSwitchConfirmed: true,
    suggestions: [suggestion],
    tabs: [tab(2, 'Target', 'https://target.test/')],
    activeTabId: 1,
  })

  assert.equal(resolution.scope, null)
  assert.equal(resolution.openTabId, 2)
  assert.equal(resolution.consumeWithoutNavigation, false)
})
