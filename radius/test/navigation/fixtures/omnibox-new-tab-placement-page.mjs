/* global window, setTimeout */
import { RendererOmniboxSubmissionService } from '../../../src/renderer/features/navigation/services/renderer-omnibox-submission-service'
import { RendererOmniboxLocalScopeService } from '../../../src/renderer/features/navigation/services/renderer-omnibox-local-scope-service'
import { RendererOmniboxActionService } from '../../../src/renderer/features/navigation/services/renderer-omnibox-action-service'
import { TabManager } from '../../../src/renderer/features/tabs/runtime/tab-manager'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function waitFor(read, label) {
  for (let i = 0; i < 500; i++) { const result = read(); if (result) return result; await pause(10) }
  throw new Error(`Timed out: ${label}`)
}
const compact = snapshot => ({ ids: snapshot.ids, activeTabId: snapshot.activeTabId,
  states: snapshot.states.map(({ id, groupId, pinned, openerTabId }) => ({ id, groupId, pinned, openerTabId })) })

export async function run({ kind, nativeMatch, opensNewTab, origin, control }) {
  const ns = window.webContents
  const source = ns.createTab({ url: `${origin}/source`, active: true, allowPopups: true, pinned: kind === 'pinned-tab' })
  await source.whenReady()
  await waitFor(() => source.title === 'Source', 'source page')
  const siblings = ['before', 'after'].map(name => ns.createTab({ url: `${origin}/${name}`, active: false }))
  const grouped = kind.includes('group')
  const groupId = grouped ? ns.groupTabs([siblings[0], source, siblings[1]], { title: kind, color: 'blue',
    metadata: { ...(kind.includes('pinned') ? { electronPersistentTabGroupPlacement: { sectionRank: 1, sectionOrder: 0 } } : {}),
      radius: { group: { id: 'owned-fixture', pinned: kind.includes('pinned') } } },
  }) : -1
  if (kind.includes('split')) ns.splitTabs(source, siblings[1], { direction: 'right' })
  ns.createTab({ url: `${origin}/tail`, active: false })
  ns.activateTab(source)
  if (kind.includes('collapsed')) ns.updateTabGroup(groupId, { collapsed: true })
  const engine = await source.search.addEngine('Owned search', 'owned.test', `${origin}/search?q=%s`)
  await source.search.setDefault(engine.modelIndex)
  const input = 'synthetic destination check'
  const batch = await source.omnibox.suggest({ input, focusType: 'typed', currentUrl: `${origin}/source`, maxResults: 8 })
  const nativeLineIndex = batch.suggestions.findIndex(s => s.type.startsWith('search') && s.destinationUrl.startsWith(origin))
  if (nativeLineIndex < 0) throw new Error('Missing owned search match')
  const match = batch.suggestions[nativeLineIndex]
  const row = { id: match.matchId, requestId: batch.requestId, nativeLineIndex, title: input,
    type: match.type, url: match.destinationUrl, fillIntoEdit: input }
  const before = compact(ns.getCurrentWindowSnapshot(source))
  const manager = new TabManager()
  for (const handle of ns.getAll({ adopt: true })) manager.adopt(handle)
  const popupProjections = []
  manager.setPopupOpenHandler(() => popupProjections.push(manager.list().map(tab => tab.id)))
  const topology = []
  const unsubscribe = ns.onCurrentWindowSnapshotChanged(snapshot => {
    if (snapshot.ids.length > before.ids.length) topology.push(compact(snapshot))
  })
  let result
  try {
    if (control === 'page-link') {
      await source.executeJavaScript("document.getElementById('child').click()")
    } else if (control === 'explicit-group') {
      ns.createTab({ url: `${origin}/explicit`, active: true, group: { groupId } })
    } else if (control === 'native-background') {
      result = await source.omnibox.openSelection({ requestId: batch.requestId, matchId: match.matchId,
        index: nativeLineIndex, disposition: 'new-background-tab' })
    } else {
      const host = { warn: () => {} }
      const service = new RendererOmniboxSubmissionService(new RendererOmniboxLocalScopeService(),
        new RendererOmniboxActionService(host), host)
      result = await service.submit({ opensNewTab,
        response: { action: 'submit', value: input, ...(nativeMatch ? {
          selectedSuggestion: { id: row.id, requestId: row.requestId, index: 0 },
        } : {}) },
        initialValue: '', currentUrl: `${origin}/source`, isShowingFriendlyUrlValue: false,
        suggestions: nativeMatch ? [row] : [], suggestionsByValue: new Map(nativeMatch ? [[input, row]] : []),
        tabs: [], activeTabId: source.id,
        searchProvider: { id: 'owned', name: 'Owned search', searchUrlTemplate: `${origin}/search?q={searchTerms}` },
        api: source.omnibox,
        ports: { drainQueuedInputEvents: async () => {}, readLatestInput: () => input,
          setSessionSelection: () => {}, openPageSearch: () => {},
          navigate: url => { if (opensNewTab) ns.createTab({ url, active: true }); else source.loadURL(url) },
        },
      })
    }
    const creates = opensNewTab || Boolean(control)
    if (creates) await waitFor(() => ns.getCurrentWindowSnapshot(source).ids.length > before.ids.length, 'created tab')
    const handles = ns.getAll({ adopt: true })
    const destination = creates ? handles.find(h => !before.ids.includes(h.id)) : source
    // Background guests may defer their renderer until activation. Placement
    // and foreground selection must be checked without activating them here.
    if (control !== 'native-background') await waitFor(() => destination.title === 'Result', 'destination content')
    await pause(30)
    return { kind, nativeMatch, opensNewTab, control, result: result?.kind ?? result?.handled,
      sourceId: source.id, sourceGroupId: groupId, before,
      after: compact(ns.getCurrentWindowSnapshot(source)), topology,
      destinationId: destination.id, sourceUrl: source.url, destinationUrl: destination.url,
      popupProjections,
      parity: ns.getCurrentWindowNativeTabModelParity() }
  } finally { manager.disconnect(); unsubscribe(); source.omnibox.stopSuggest(batch.requestId) }
}
