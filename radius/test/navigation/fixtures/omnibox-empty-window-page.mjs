/* global window */
import assert from 'node:assert/strict'
import { rendererOmniboxSubmissionService } from '../../../src/renderer/features/navigation/services/renderer-omnibox-submission-service'
import { DEFAULT_SEARCH_PROVIDER } from '../../../src/shared/navigation/intent'
import { createRendererOmniboxAutocompleteSource } from '../../../src/renderer/features/navigation/services/renderer-omnibox-autocomplete-source'

export async function run({ partition, origin }) {
  const ns = window.webContents
  const profile = { partition, allowChromeHistory: true, allowChromeSettings: true, allowChromeWebUI: true }
  const url = origin + '/saved-bookmark'
  const source = createRendererOmniboxAutocompleteSource(profile, ns)
  const other = createRendererOmniboxAutocompleteSource({ ...profile, partition: 'persist:other-autocomplete' }, ns)
  try {
    assert.deepEqual(ns.getCurrentWindowSnapshot().ids, [])
    await source.bookmarks.create({ parentId: '1', title: 'Quasar unique bookmark', url })
    assert.deepEqual(await other.bookmarks.search('Quasar'), [], 'profiles must remain isolated')
    let results = await source.omnibox.suggest({ input: 'Quasar', currentUrl: '', waitForDone: true, maxResults: 12 })
    assert(results.suggestions.some(row => row.destinationUrl === url), JSON.stringify(results))
    const { sessionId } = await source.omnibox.startSession({ currentUrl: '', maxResults: 12 })
    results = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { unsubscribe(); reject(new Error('Streaming bookmark suggestions timed out')) }, 5000)
      const unsubscribe = source.omnibox.onResultChanged(event => {
        if (event.sessionId !== sessionId || !event.result.suggestions.some(row => row.destinationUrl === url)) return
        clearTimeout(timer)
        unsubscribe()
        resolve(event.result)
      })
      source.omnibox.updateSessionInput(sessionId, 'Quasar', { currentUrl: '' })
    })
    const index = results.suggestions.findIndex(row => row.destinationUrl === url)
    assert.deepEqual(ns.getCurrentWindowSnapshot().ids, [], 'suggesting must not create tabs')
    const result = results.suggestions[index]
    const suggestion = { id: result.matchId, requestId: results.requestId,
      nativeLineIndex: result.nativeLineIndex ?? index, type: result.type,
      title: result.contents, url: result.destinationUrl }
    const service = rendererOmniboxSubmissionService
    const navigations = []
    const submitted = await service.submit({
      opensNewTab: true, activeTabId: null, currentUrl: '', initialValue: '',
      isShowingFriendlyUrlValue: false, searchProvider: DEFAULT_SEARCH_PROVIDER,
      suggestions: [suggestion], suggestionsByValue: new Map([[url, suggestion]]), tabs: [],
      api: source.omnibox,
      response: { action: 'submit', value: url, selectedSuggestion: { id: suggestion.id,
        index: 0, requestId: results.requestId, type: suggestion.type } },
      ports: { drainQueuedInputEvents: async () => {}, readLatestInput: () => 'Quasar',
        setSessionSelection: () => {}, openPageSearch: () => {},
        navigate: target => { navigations.push(target); ns.createTab({ url: target, partition, active: true }) },
      },
    })
    assert.equal(submitted.kind, 'native-open')
    assert.deepEqual(navigations, [url])
    // Native creation is acknowledged before its window-change event reaches
    // the renderer's snapshot cache.
    for (let attempt = 0; attempt < 100 && ns.getCurrentWindowSnapshot().ids.length === 0; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const snapshot = ns.getCurrentWindowSnapshot()
    assert.equal(snapshot.ids.length, 1, 'selection creates exactly one real tab')
    assert.notEqual(snapshot.activeTabId, source.id)
    assert.equal(source.url, 'about:blank')
    await source.omnibox.closeSession(sessionId)
    return { streaming: true, suggestionType: result.type, suggestionUrl: result.destinationUrl,
      sourceId: source.id, createdTabId: snapshot.activeTabId, tabCountAfterSelection: snapshot.ids.length }
  } finally { source.destroy(); other.destroy() }
}
