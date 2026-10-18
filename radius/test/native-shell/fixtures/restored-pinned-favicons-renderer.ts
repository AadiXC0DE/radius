import { RendererTabSessionRestoreService } from '../../../src/renderer/features/tabs/runtime/renderer-tab-session-restore-service'
import { warmRestoredTabFavicons } from '../../../src/renderer/features/tabs/runtime/tab-session-restore-helpers'
import { clearFaviconCacheForTest, getRenderableFaviconSrc, subscribeFaviconCache } from '../../../src/renderer/shared/lib/favicon-cache'
import { selectNativeBrowserShellState } from '../../../src/renderer/features/native-shell/native-browser-shell-state'
import { sanitizeNativeBrowserShellState } from '../../../src/shared/native-shell/sanitize'
import type { BrowserShellTabSessionSnapshot } from '../../../src/shared/tabs/tab-session'
import type { BrowserTab } from '../../../src/renderer/features/tabs/runtime/browser-tab-model'
import type { WorkspaceSnapshot } from '../../../src/renderer/features/tabs/workspace/tab-workspace-model'

export async function verify(persisted: BrowserShellTabSessionSnapshot | null) {
  clearFaviconCacheForTest()
  const ns = window.webContents
  if (!ns) throw new Error('The native tab API is required for the restore regression')
  const native = ns.getCurrentWindowSnapshot()
  const handles = ns.getAll({ adopt: true })
  // Native startup can populate the manager with only the active handle;
  // dormant pins remain present in the authoritative native snapshot.
  const startupHandles = persisted ? handles : handles.filter(handle => handle.id === native.activeTabId)
  const handlesById = new Map(handles.map(handle => [handle.id, handle]))
  let workspace = {
    workspaceRevision: 0, nativeRevision: native.revision, nativeLayoutRevision: native.layoutRevision,
    activeTabId: native.activeTabId, orderedTabIds: native.ids, displayTabIds: native.ids,
    statesById: new Map(native.states.map(state => [state.id, state])),
    groups: [], sections: [], splits: native.layout, cause: null,
  } as WorkspaceSnapshot
  let warmCalls = 0
  const service = new RendererTabSessionRestoreService()
  service.bind({}, {
    // Exercise the restore service's production decision and image/cache path
    // against real native handles/snapshots, without unrelated chat observers.
    tabManager: { adopt: () => {}, batch: operation => operation(), foldNativeSnapshotOrder: () => true,
      list: () => startupHandles, open: () => { throw new Error('restore must not create another tab') },
      allowChromeHistory: true, allowChromeSettings: true, allowChromeWebUI: true,
      browserName: 'Radius', browserLogo: '' },
    workspaceModel: { getLatest: () => workspace, publishCoherent: () => {},
      restoreCommittedSnapshot: (snapshot, options) => {
        workspace = { ...workspace, nativeRevision: snapshot.revision,
          activeTabId: options.activeTabId ?? snapshot.activeTabId, groups: options.groups ?? [],
          splits: options.splits ?? workspace.splits }
        return true
      } },
    applyNativeTransaction: () => { throw new Error('favicon hydration must not mutate native tabs') },
    restoreNativeSession: () => { throw new Error('do not restore duplicate tabs') },
    getContentViewKeybindingsPreloadPath: () => undefined, getContentWebPreferences: () => '',
    getCurrentWindowSnapshot: () => native, getNewtabPresentationSeed: () => null,
    warmFavicons: (tabs, ownedHandles) => { warmCalls++; warmRestoredTabFavicons(tabs, ownedHandles) },
    onCommitted: () => {},
  })
  const blank = sanitizeNativeBrowserShellState({})
  const project = () => selectNativeBrowserShellState({
    activeTabId: native.activeTabId, accentColor: '#336699', legacyCollapsedSectionIds: new Set(),
    dark: false, nativeLayoutRevision: native.layoutRevision, nativeRevision: native.revision,
    profileName: 'Favicon test', projectsById: {}, resolveFavicon: getRenderableFaviconSrc,
    shellId: 'favicon-test', sidebarCollapsed: false, legacySidebarWidth: 260, sidebarMinimumWidth: 180,
    contentFullscreenWebContentsId: null, browserContentHidden: false,
    singlePaneLayout: blank.singlePaneLayout, addressBarPresentation: blank.addressBarPresentation,
    nativeSplitControlEnabled: false, downloadsPresentation: blank.downloadsPresentation,
    splitLayout: workspace.splits, tabGroupSections: [], workspaceRevision: 1,
    tabs: native.states.map(state => ({ ...state, tabId: state.id, webContentsId: state.id,
      browserOpenerTabId: state.openerTabId ?? -1, active: state.id === native.activeTabId,
      favicons: state.favicons ?? [], title: state.title ?? '', url: state.url ?? '' }) as BrowserTab),
  })
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => { unsubscribe(); reject(new Error('restored pin pixels never reached the sidebar')) }, 5000)
    const unsubscribe = subscribeFaviconCache(() => {
      if (project().tabs.filter(tab => tab.pinned && tab.favicons.length).length !== 2) return
      clearTimeout(timer); unsubscribe(); resolve()
    })
  })
  service.adoptPrecreated(startupHandles, persisted)
  await ready
  const state = project()
  const after = ns.getCurrentWindowSnapshot()
  return {
    mode: persisted ? 'explicit-session' : 'native-only', warmCalls,
    iconPresent: state.tabs.map(tab => tab.favicons.length > 0),
    distinctPinnedImages: state.tabs[0].favicons[0] !== state.tabs[1].favicons[0],
    sameNativeTopology: JSON.stringify([native.ids, native.activeTabId, native.states.map(t => t.pinned)]) ===
      JSON.stringify([after.ids, after.activeTabId, after.states.map(t => t.pinned)]),
    selectedRestoredPins: after.states.some(tab => tab.pinned && tab.highlighted),
    dormantPinsPreserved: native.states.filter(tab => tab.materialized === false).length >= 2 &&
      native.states.filter(tab => tab.materialized === false).every(tab =>
        after.states.find(candidate => candidate.id === tab.id)?.materialized === false),
    nativeMetadata: after.states.map(tab => ({ id: tab.id, pinned: tab.pinned,
      favicons: tab.favicons, materialized: tab.materialized,
      hasHandle: handlesById.has(tab.id) })),
  }
}
