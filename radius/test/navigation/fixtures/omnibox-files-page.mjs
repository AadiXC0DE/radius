/* global window */
import { createFilePickerSubactions, filePickerAction, openFilePickerWorkspaces } from '../../../src/renderer/features/navigation/services/renderer-omnibox-subactions'
import { TabManager } from '../../../src/renderer/features/tabs/runtime/tab-manager'
import { TabWorkspaceModel } from '../../../src/renderer/features/tabs/workspace/tab-workspace-model'
import { browserShellMetadataWithTabExtras, browserShellTabExtrasFromMetadata } from '../../../src/renderer/features/tabs/state/tab-extras-store'
import { parseFileViewerPageUrl } from '../../../src/shared/internal-pages/urls'
import { BROWSER_SHELL_LIST_WORKSPACE_FILES_CHANNEL } from '../../../src/shared/files/contracts'

export async function run({ projectPath, worktreePath, pinned, selectedWorktree, singleWorkspace }) {
  window.browserShell ??= {}
  const { ipcRenderer } = window.require('electron')
  const ns = window.webContents
  const projectTab = ns.createTab({ url: 'about:blank', active: true })
  const worktreeTab = ns.createTab({ url: 'about:blank', active: false })
  const groups = [projectTab, worktreeTab].map((tab, i) => {
    const id = `owned-${i}`
    const nativeGroupId = ns.groupTabs([tab], { title: id, color: 'blue', metadata: {
      ...(pinned ? { electronPersistentTabGroupPlacement: { sectionRank: 1, sectionOrder: i } } : {}),
      radius: { group: { id, pinned, projectId: id, kind: 'project-chat' } },
    } })
    return { id, nativeGroupId, projectId: id, kind: 'project-chat', name: id,
      tabIds: [tab.id], pinned, collapsed: false, createdAt: 0 }
  })
  const manager = new TabManager()
  for (const handle of ns.getAll({ adopt: true })) manager.adopt(handle)
  const workspace = new TabWorkspaceModel()
  workspace.restoreCommittedSnapshot(ns.getCurrentWindowSnapshot(projectTab), { groups })
  workspace.bindNativeCapabilities({
    readNativeSnapshot: () => ns.getCurrentWindowSnapshot(projectTab),
    resolveLiveNativeGroupId: group => groups.find(item => item.id === (typeof group === 'string' ? group : group.id))?.nativeGroupId ?? null,
  })
  const projects = { 'owned-0': { rootPath: projectPath, label: 'Project', kind: 'project' },
    'owned-1': { rootPath: worktreePath, label: 'Worktree', kind: 'worktree', sourceProjectPath: projectPath },
    closed: { rootPath: '/not-open', label: 'Closed' } }
  const tabs = () => ns.getCurrentWindowSnapshot(projectTab).states.map(state => ({...state, tabId: state.id}))
  const readWorkspaces = () => openFilePickerWorkspaces({ tabs: tabs(),
    tabGroups: singleWorkspace ? [groups[selectedWorktree ? 1 : 0]] : groups,
    tabGroupSections: singleWorkspace ? [groups[selectedWorktree ? 1 : 0]] : groups }, projects, () => undefined)
  const reads = [], opened = []
  const stages = []
  const picker = createFilePickerSubactions('owned-files', {
    profileKey: () => 'owned-profile',
    readWorkspaces,
    listFiles: request => { reads.push(request); return ipcRenderer.invoke(BROWSER_SHELL_LIST_WORKSPACE_FILES_CHANNEL, request) },
    readTabs: () => ({ tabs: tabs(),
      addTab: () => { throw new Error('File must open in its selected workspace group') },
      addTabToGroupRight: async (id, url, options) => {
        const group = groups.find(group => group.id === id)
        const after = manager.list().find(tab => tab.id === group.tabIds.at(-1))
        const destination = workspace.resolveNewTabGroupDestination(id, { after })
        if (!destination) throw new Error('No native group destination')
        stages.push(JSON.parse(JSON.stringify({ id, destination: destination.group, snapshot: ns.getCurrentWindowSnapshot(projectTab) })))
        await ipcRenderer.invoke('owned-files:stage', stages.at(-1))
        const tab = manager.open(url, { active: true, group: destination.group, placement: { after },
          metadata: browserShellMetadataWithTabExtras(undefined, options.tabExtras, pinned) })
        opened.push({ id: tab.id, url })
        // Mirror the production runtime's commit publication; subsequent
        // actions must resolve the new last member, not a stale group index.
        group.tabIds.push(tab.id)
        workspace.restoreCommittedSnapshot(ns.getCurrentWindowSnapshot(projectTab), { groups })
        return tab.id
      },
      setActiveTab: async id => ns.activateTab(manager.list().find(tab => tab.id === id)),
      loadAddress: async (url, { tabId }) => { manager.list().find(tab => tab.id === tabId).loadURL(url); return url },
    }),
  })
  try {
    const entry = filePickerAction('owned-files', readWorkspaces())
    const roots = await picker.read({ path: [entry.subaction.id], query: '', revision: 1 })
    const path = singleWorkspace ? [entry.subaction.id] : ['files', roots[selectedWorktree ? 1 : 0].subaction.id]
    const results = await picker.read({ path, query: 'sapt:3:2', revision: 2 })
    await picker.perform(results.find(row => row.title === 'app.ts'))
    const first = ns.getCurrentWindowSnapshot(projectTab)
    const id = opened[0].id
    // Navigating away and reopening must select, not duplicate, this file tab.
    ns.activateTab(projectTab)
    const again = await picker.read({ path, query: 'app', revision: 3 })
    await picker.perform(again.find(row => row.title === 'app.ts'))
    const unicode = await picker.read({ path, query: 'a b#ü', revision: 4 })
    await picker.perform(unicode.find(row => row.title === 'a b#ü.ts'))
    const final = ns.getCurrentWindowSnapshot(projectTab)
    return { rootTitles: roots.map(row => row.title), directSearch: roots.every(row => !row.subaction),
      entryPlaceholder: entry.subaction.placeholder, reads, opened, stages,
      first: { ids: first.ids, activeTabId: first.activeTabId, state: first.states.find(state => state.id === id) },
      final: { ids: final.ids, activeTabId: final.activeTabId },
      parsed: opened.map(row => parseFileViewerPageUrl(row.url)),
      expectedGroupId: groups[selectedWorktree ? 1 : 0].nativeGroupId,
      extras: browserShellTabExtrasFromMetadata(first.states.find(state => state.id === id).metadata),
      parity: ns.getCurrentWindowNativeTabModelParity() }
  } finally { manager.disconnect() }
}
