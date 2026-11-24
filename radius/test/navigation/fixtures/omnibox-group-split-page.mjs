/* global window */
import { omnibarDefaultActionContext, performOmnibarDefaultAction } from '../../../src/renderer/features/navigation/services/renderer-omnibox-default-actions'
import { RendererTabSplitService } from '../../../src/renderer/features/tabs/runtime/renderer-tab-split-service'
import { TabWorkspaceModel } from '../../../src/renderer/features/tabs/workspace/tab-workspace-model'
import { TabManager } from '../../../src/renderer/features/tabs/runtime/tab-manager'
import { browserShellTabExtrasFromMetadata } from '../../../src/renderer/features/tabs/state/tab-extras-store'
import { findSlotContainingTab, visibleTabIds } from '../../../src/renderer/features/tabs/lib/tab-slots'
import { parseTerminalPopoutPageUrl } from '../../../src/shared/internal-pages/urls'
import { rendererChatRuntimeService } from '../../../src/renderer/features/chat/host/renderer-chat-runtime-service'

export async function run({ action, pinned, nested, project, opensNewTab }) {
  window.browserShell ??= {}
  const ns = window.webContents
  const source = ns.createTab({ url: 'about:blank', active: true })
  const peer = ns.createTab({ url: 'about:blank', active: false })
  const groupId = ns.groupTabs([source, peer], { title: 'Owned group', color: 'blue',
    metadata: { ...(pinned ? { electronPersistentTabGroupPlacement: { sectionRank: 1, sectionOrder: 0 } } : {}),
      radius: { group: { id: 'owned-group', pinned } } },
  })
  if (nested) ns.splitTabs(source, peer, { direction: 'down' })
  ns.activateTab(source)
  const before = ns.getCurrentWindowSnapshot(source)
  const group = { id: 'owned-group', nativeGroupId: groupId, tabIds: [source.id, peer.id],
    name: 'Owned group', pinned, collapsed: false, createdAt: 0 }
  const manager = new TabManager()
  for (const handle of ns.getAll({ adopt: true })) manager.adopt(handle)
  const workspace = new TabWorkspaceModel()
  workspace.restoreCommittedSnapshot(before, { groups: [group], splits: before.layout })
  workspace.bindNativeCapabilities({
    readNativeSnapshot: () => ns.getCurrentWindowSnapshot(source),
    splitWithNewTab: (anchor, url, options) => {
      const result = manager.splitWithNewTab(manager.list().find(handle => handle.id === anchor), url, options)
      return { tabId: result.tab.id, snapshot: result.snapshot,
        acceptedRevision: result.snapshot.revision, acceptedLayoutRevision: result.snapshot.layoutRevision }
    },
  })
  const split = new RendererTabSplitService()
  const commits = [], attached = [], snapshots = []
  split.bind({}, { tabManager: manager, workspaceModel: workspace,
    readNativeSnapshot: () => ns.getCurrentWindowSnapshot(source),
    onCommitted: commit => commits.push({ tabId: commit.tabId, targetUrl: commit.targetUrl }),
  })
  const extras = project ? { projectPath: '/tmp/owned-worktree', projectLabel: 'Owned worktree', profileId: 'owned-profile',
    persistenceRootPath: '/tmp/owned-worktree', workspaceKind: 'worktree', workspaceId: 'owned-worktree',
    sourceProjectPath: '/tmp/owned-project', activeConversationId: 'must-not-copy' } : undefined
  const projectActions = { readTabExtras: id => id === source.id ? extras : undefined,
    startChatInCurrentTab: () => { throw new Error('must create a split, not replace source') },
    attachProject: (tabId, value) => attached.push({ tabId, value }) }
  const tabs = { tabs: before.states.map(state => ({ ...state, tabId: state.id })), tabGroups: [group],
    addTab: () => { throw new Error('must not create an ordinary tab') },
    addTabToGroupRight: () => { throw new Error('Command must create a split') },
    splitTabWithUrl: split.splitTabWithUrl }
  const context = { ...omnibarDefaultActionContext(tabs, source.id, projectActions.readTabExtras), opensNewTab }
  const unsubscribe = ns.onCurrentWindowSnapshotChanged(snapshot => {
    if (snapshot.ids.length > before.ids.length) snapshots.push(snapshot)
  })
  try {
    const id = await performOmnibarDefaultAction(action, context, true, tabs, () => 'owned-terminal', undefined, projectActions)
    const after = ns.getCurrentWindowSnapshot(source)
    const state = after.states.find(state => state.id === id)
    const leafIds = visibleTabIds(findSlotContainingTab(after.layout, id).root)
    return { id, sourceId: source.id, sourceUrl: source.url, beforeIds: before.ids, afterIds: after.ids,
      groupId, createdGroupId: state.groupId, activeTabId: after.activeTabId, leafIds,
      metadata: browserShellTabExtrasFromMetadata(state.metadata),
      // A fresh chat split starts with its source tab's runtime selection.
      expectedProject: action === 'new-chat-in-group'
        ? { ...context.groupProject, startChatRuntime: rendererChatRuntimeService.getRuntimeSelectionForTab(source.id) }
        : context.groupProject,
      attached, commits, terminal: parseTerminalPopoutPageUrl(commits[0]?.targetUrl),
      parity: ns.getCurrentWindowNativeTabModelParity(),
      creationSnapshots: snapshots.map(snapshot => {
        const created = snapshot.states.find(state => state.id === id)
        return { groupId: created?.groupId, metadata: browserShellTabExtrasFromMetadata(created?.metadata) }
      }) }
  } finally { unsubscribe(); manager.disconnect() }
}
